import crypto from 'node:crypto';
import {
  authenticateBearer,
  isTokenActive,
  issueToken,
  listTokens,
  revokeToken,
  ALL_SCOPES,
} from './auth_store.mjs';
import { handleMcpRpcMessage } from './mcp_core.mjs';

const mcpSessions = new Map();
const activeSseEntries = new Set();

const LOOPBACK_ADDRESSES = new Set([
  '127.0.0.1',
  '::1',
  '::ffff:127.0.0.1',
]);

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const SSE_HEARTBEAT_MS = 15_000;
const MAX_SESSIONS = 100_000;
const MAX_SESSIONS_PER_USER = 100;
const MAX_SSE_TOTAL = 2000;
const MAX_SSE_PER_USER = 20;
const MAX_BATCH_SIZE = 50;
const LOCAL_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i;

function closeSseMatching(predicate) {
  for (const entry of [...activeSseEntries]) {
    if (predicate(entry)) {
      entry.close();
    }
  }
}

function countSseForUser(userId) {
  let count = 0;
  for (const entry of activeSseEntries) {
    if (entry.userId === userId) {
      count += 1;
    }
  }
  return count;
}

const sessionSweepTimer = setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL_MS;

  for (const [sessionId, entry] of mcpSessions) {
    if (entry.lastSeen < cutoff) {
      mcpSessions.delete(sessionId);
    }
  }
}, SESSION_SWEEP_INTERVAL_MS);

sessionSweepTimer.unref();

function isSameOriginLoopback(req) {
  const origin = typeof req.headers['origin'] === 'string' ? req.headers['origin'].trim() : '';
  if (!origin) {
    return true;
  }
  const hostHeader = typeof req.headers['host'] === 'string' ? req.headers['host'].trim() : '';
  if (!hostHeader) {
    return false;
  }
  try {
    const originUrl = new URL(origin);
    if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
      return false;
    }
    const hostname = originUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '::1') {
      return false;
    }
    return originUrl.host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

function isAdminRequest(req) {
  if (!isSameOriginLoopback(req)) {
    return false;
  }

  const expected = process.env.XZY_MCP_ADMIN_SECRET;
  if (typeof expected === 'string' && expected.length > 0) {
    const supplied = req.headers['x-admin-secret'];
    if (typeof supplied !== 'string' || supplied.length === 0) {
      return false;
    }

    const expectedBuffer = Buffer.from(expected, 'utf8');
    const suppliedBuffer = Buffer.from(supplied, 'utf8');

    if (expectedBuffer.length !== suppliedBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuffer, suppliedBuffer);
  }

  const remoteAddress = req.socket?.remoteAddress;
  return LOOPBACK_ADDRESSES.has(remoteAddress);
}

function getResourceUrl(req) {
  const forwardedProto = req.headers['x-forwarded-proto'];

  const candidate = typeof forwardedProto === 'string'
    ? forwardedProto.split(',', 1)[0].trim().toLowerCase()
    : 'http';

  const proto = candidate === 'https' ? 'https' : 'http';
  const host = req.headers.host;

  if (
    typeof host !== 'string' ||
    host.length === 0 ||
    host.length > 255 ||
    /[\s/\\?#@,]/u.test(host)
  ) {
    return null;
  }

  try {
    const url = new URL(`${proto}://${host}/mcp`);

    if (
      !url.hostname ||
      url.username ||
      url.password ||
      url.pathname !== '/mcp' ||
      url.search ||
      url.hash
    ) {
      return null;
    }

    return `${proto}://${host}/mcp`;
  } catch {
    return null;
  }
}

function sendUnauthorized(res, sendJson) {
  res.setHeader('WWW-Authenticate', 'Bearer realm="xuzhiyan-mcp"');
  sendJson(res, 401, { error: 'unauthorized' });
}

function sendForbidden(res, sendJson) {
  sendJson(res, 403, { error: 'forbidden' });
}

function sendEmpty(res, statusCode) {
  res.statusCode = statusCode;
  res.end();
}

function isAuthError(error) {
  return error?.name === 'AuthError' ||
    error?.constructor?.name === 'AuthError';
}

function getErrorStatus(error, fallback = 500) {
  const status = error?.statusCode ?? error?.httpStatus ?? error?.status;

  if (Number.isInteger(status) && status >= 400 && status <= 599) {
    return status;
  }

  if (error instanceof SyntaxError) {
    return 400;
  }

  if (error?.code === 'ERR_BODY_TOO_LARGE') {
    return 413;
  }

  return fallback;
}

function sendRequestError(res, sendJson, error, isAdmin = false) {
  if (res.destroyed || res.writableEnded) {
    return;
  }

  if (res.headersSent) {
    res.end();
    return;
  }

  const authError = isAuthError(error);
  const status = getErrorStatus(error, authError ? 400 : 500);

  if (!isAdmin && status === 401) {
    sendUnauthorized(res, sendJson);
    return;
  }

  let message;

  if (status >= 500) {
    message = 'internal_server_error';
  } else if (status === 413) {
    message = 'payload_too_large';
  } else if (error instanceof SyntaxError) {
    message = 'invalid_json';
  } else if (authError && typeof error.message === 'string') {
    message = error.message;
  } else if (status === 403) {
    message = 'forbidden';
  } else {
    message = 'invalid_request';
  }

  sendJson(
    res,
    status,
    isAdmin
      ? { ok: false, error: message }
      : { error: message },
  );
}

function getSessionId(req) {
  const value = req.headers['mcp-session-id'];

  return typeof value === 'string' && value.length > 0
    ? value
    : null;
}

function getSession(sessionId) {
  if (!sessionId) {
    return null;
  }

  const entry = mcpSessions.get(sessionId);

  if (!entry) {
    return null;
  }

  if (Date.now() - entry.lastSeen > SESSION_TTL_MS) {
    mcpSessions.delete(sessionId);
    return null;
  }

  return entry;
}

function createSession(userId) {
  const cutoff = Date.now() - SESSION_TTL_MS;
  let userCount = 0;
  let oldestUserSessionId = null;
  let oldestUserLastSeen = Infinity;

  for (const [id, entry] of mcpSessions) {
    if (entry.lastSeen < cutoff) {
      mcpSessions.delete(id);
      continue;
    }
    if (entry.userId === userId) {
      userCount += 1;
      if (entry.lastSeen < oldestUserLastSeen) {
        oldestUserLastSeen = entry.lastSeen;
        oldestUserSessionId = id;
      }
    }
  }

  if (userCount >= MAX_SESSIONS_PER_USER && oldestUserSessionId) {
    mcpSessions.delete(oldestUserSessionId);
    closeSseMatching((entry) => entry.sessionId === oldestUserSessionId);
  }

  if (mcpSessions.size >= MAX_SESSIONS) {
    return null;
  }

  const sessionId = crypto.randomUUID();
  const now = Date.now();

  mcpSessions.set(sessionId, {
    userId,
    createdAt: now,
    lastSeen: now,
  });

  return sessionId;
}

function rpcError(id, code, message) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  };
}

function isRpcNotification(item) {
  return (
    item !== null &&
    typeof item === 'object' &&
    !Array.isArray(item) &&
    item.jsonrpc === '2.0' &&
    typeof item.method === 'string' &&
    !Object.hasOwn(item, 'id')
  );
}

function getRpcId(item) {
  const id = item?.id;

  return typeof id === 'string' ||
    (typeof id === 'number' && Number.isFinite(id))
    ? id
    : null;
}

async function processRpcItem(item, auth) {
  try {
    const result = await handleMcpRpcMessage(item, auth);

    if (isRpcNotification(item)) {
      return null;
    }

    return result ?? null;
  } catch (error) {
    if (isRpcNotification(item)) {
      return null;
    }

    const id = getRpcId(item);

    if (isAuthError(error)) {
      const status = getErrorStatus(error, 403);

      return rpcError(
        id,
        status === 401 ? -32001 : -32003,
        status === 401 ? 'Unauthorized' : 'Forbidden',
      );
    }

    if (
      Number.isInteger(error?.code) &&
      error.code >= -32768 &&
      error.code <= -32000
    ) {
      return rpcError(
        id,
        error.code,
        error.code === -32003 ? 'Forbidden' : 'Request failed',
      );
    }

    return rpcError(id, -32603, 'Internal error');
  }
}

async function handleMcpPost(req, res, auth, readJsonBody, sendJson) {
  let body;

  try {
    body = await readJsonBody(req);
  } catch (error) {
    if (getErrorStatus(error) === 413) {
      sendJson(res, 413, { error: 'payload_too_large' });
      return;
    }

    if (error instanceof SyntaxError || getErrorStatus(error) === 400) {
      sendJson(res, 400, rpcError(null, -32700, 'Parse error'));
      return;
    }

    throw error;
  }

  const isBatch = Array.isArray(body);
  const items = isBatch ? body : [body];

  if (items.length === 0) {
    sendJson(res, 200, rpcError(null, -32600, 'Invalid Request'));
    return;
  }

  if (items.length > MAX_BATCH_SIZE) {
    sendJson(res, 400, rpcError(null, -32600, 'Batch too large'));
    return;
  }

  const hasInitialize = items.some(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      item.method === 'initialize',
  );

  if (hasInitialize) {
    const sessionId = createSession(auth.userId);

    if (!sessionId) {
      sendJson(res, 503, { error: 'session_capacity_exceeded' });
      return;
    }

    res.setHeader('Mcp-Session-Id', sessionId);
  }

  const responses = [];

  for (const item of items) {
    const result = await processRpcItem(item, auth);

    if (result !== null && result !== undefined) {
      responses.push(result);
    }
  }

  if (res.destroyed || res.writableEnded) {
    return;
  }

  if (responses.length === 0) {
    sendEmpty(res, 202);
    return;
  }

  sendJson(res, 200, isBatch ? responses : responses[0]);
}

function handleMcpGet(req, res, sessionId, auth, sendJson) {
  if (activeSseEntries.size >= MAX_SSE_TOTAL || countSseForUser(auth.userId) >= MAX_SSE_PER_USER) {
    sendJson(res, 429, { error: 'too_many_sse_connections' });
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');

  if (req.httpVersionMajor === 1) {
    res.setHeader('Connection', 'keep-alive');
  }

  let timer = null;
  let closed = false;
  let sseRecord = null;

  function cleanup() {
    if (closed) {
      return;
    }

    closed = true;

    if (sseRecord) {
      activeSseEntries.delete(sseRecord);
    }

    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }

    req.off('close', cleanup);
    req.off('aborted', cleanup);
    res.off('close', cleanup);
    res.off('finish', cleanup);
    res.off('error', cleanup);
  }

  function closeStream() {
    cleanup();
    if (!res.destroyed && !res.writableEnded) {
      try {
        res.end();
      } catch {
        res.destroy();
      }
    }
  }

  function heartbeat() {
    if (closed || res.destroyed || res.writableEnded) {
      cleanup();
      return;
    }

    if (!isTokenActive(auth.tokenId, auth.source)) {
      closeStream();
      return;
    }

    if (sessionId) {
      const entry = getSession(sessionId);

      if (!entry || entry.userId !== auth.userId) {
        closeStream();
        return;
      }

      entry.lastSeen = Date.now();
    }

    if (res.writableNeedDrain) {
      return;
    }

    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();

      if (!res.destroyed) {
        res.destroy();
      }
    }
  }

  sseRecord = {
    userId: auth.userId,
    tokenId: auth.tokenId,
    sessionId,
    close: closeStream,
  };
  activeSseEntries.add(sseRecord);

  req.once('close', cleanup);
  req.once('aborted', cleanup);
  res.once('close', cleanup);
  res.once('finish', cleanup);
  res.once('error', cleanup);

  timer = setInterval(heartbeat, SSE_HEARTBEAT_MS);
  timer.unref();

  try {
    res.flushHeaders();
    res.write(': connected\n\n');
  } catch {
    cleanup();

    if (!res.destroyed) {
      res.destroy();
    }
  }
}

async function handleAdminRoute(
  req,
  res,
  pathname,
  readJsonBody,
  sendJson,
) {
  if (!isAdminRequest(req)) {
    sendForbidden(res, sendJson);
    return;
  }

  if (pathname === '/api/mcp/tokens') {
    if (req.method === 'GET') {
      const items = await listTokens();
      sendJson(res, 200, { ok: true, items });
      return;
    }

    const body = await readJsonBody(req);

    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, { ok: false, error: 'invalid_request' });
      return;
    }

    const result = await issueToken({
      userId: body.userId,
      label: body.label,
      scopes: body.scopes,
      expiresAt: body.expiresAt,
      ttlSeconds: body.ttlSeconds,
      ttlMs: body.ttlMs, operationId:body.operationId||req.headers['idempotency-key'],
    });

    sendJson(res, 201, result);
    return;
  }

  const encodedId = pathname.slice('/api/mcp/tokens/'.length);

  let id;

  try {
    id = decodeURIComponent(encodedId);
  } catch {
    sendJson(res, 400, { ok: false, error: 'invalid_token_id' });
    return;
  }

  if (!id || /[/\\\u0000-\u001f\u007f]/u.test(id)) {
    sendJson(res, 400, { ok: false, error: 'invalid_token_id' });
    return;
  }

  const revoked = await revokeToken(id);

  if (!revoked) {
    sendJson(res, 404, { ok: false, error: '未找到令牌' });
    return;
  }

  closeSseMatching((entry) => entry.tokenId === id);

  sendJson(res, 200, { ok: true });
}

export async function handleMcpHttp(
  req,
  res,
  parsedUrl,
  { readJsonBody, sendJson },
) {
  const pathname = parsedUrl?.pathname;
  const method = req.method;

  const isDiscovery =
    method === 'GET' &&
    pathname === '/.well-known/oauth-protected-resource';

  const isMcp =
    pathname === '/mcp' &&
    (method === 'POST' || method === 'GET' || method === 'DELETE');

  const isAdmin =
    (
      pathname === '/api/mcp/tokens' &&
      (method === 'GET' || method === 'POST')
    ) ||
    (
      method === 'DELETE' &&
      typeof pathname === 'string' &&
      /^\/api\/mcp\/tokens\/[^/]+$/u.test(pathname)
    );

  if (!isDiscovery && !isMcp && !isAdmin) {
    return false;
  }

  try {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (isDiscovery) {
      const resource = getResourceUrl(req);

      if (!resource) {
        sendJson(res, 400, { error: 'invalid_host' });
        return true;
      }

      sendJson(res, 200, {
        resource,
        bearer_methods_supported: ['header'],
        scopes_supported: ALL_SCOPES,
      });

      return true;
    }

    if (isAdmin) {
      await handleAdminRoute(
        req,
        res,
        pathname,
        readJsonBody,
        sendJson,
      );

      return true;
    }

    let auth;

    try {
      auth = await authenticateBearer(req.headers.authorization);
    } catch (error) {
      if (isAuthError(error) || getErrorStatus(error) === 401) {
        sendUnauthorized(res, sendJson);
        return true;
      }

      throw error;
    }

    if (
      !auth ||
      auth.userId === undefined ||
      auth.userId === null ||
      auth.userId === ''
    ) {
      sendUnauthorized(res, sendJson);
      return true;
    }

    const sessionId = getSessionId(req);
    const session = getSession(sessionId);

    if (session && session.userId !== auth.userId) {
      sendForbidden(res, sendJson);
      return true;
    }

    if (session) {
      session.lastSeen = Date.now();
    }

    switch (method) {
      case 'POST':
        await handleMcpPost(req, res, {...auth,transportId:session ? sessionId : undefined}, readJsonBody, sendJson);
        break;

      case 'GET':
        handleMcpGet(req, res, sessionId, auth, sendJson);
        break;

      case 'DELETE':
        if (sessionId && session) {
          mcpSessions.delete(sessionId);
          closeSseMatching((entry) => entry.sessionId === sessionId);
        }

        sendEmpty(res, 204);
        break;
    }

    return true;
  } catch (error) {
    try {
      sendRequestError(res, sendJson, error, isAdmin);
    } catch {
      if (!res.destroyed && !res.writableEnded) {
        try {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end('{"error":"internal_server_error"}');
          } else {
            res.end();
          }
        } catch {
          res.destroy();
        }
      }
    }

    return true;
  }
}
