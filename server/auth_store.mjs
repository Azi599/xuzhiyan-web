import { processAlive, operationKey, fingerprint, checkOperation, problem, auditFailure } from './store_io.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ALL_SCOPES = Object.freeze([
  'chat:ask',
  'sessions:read',
  'reports:write',
  'reports:read',
  'axioms:read',
]);

export const DEFAULT_LOCAL_OWNER = 'local';

const DATA_ROOT = process.env.XZY_DATA_ROOT
  ? path.resolve(process.env.XZY_DATA_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');

const TOKENS_FILE = path.join(DATA_ROOT, 'mcp_tokens.json');
const SESSIONS_ROOT = path.join(DATA_ROOT, 'sessions');

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/-]+=*$/;
const LOCK_TIMEOUT_MS = 5000;
const LOCK_RETRY_MS = 20;
const STALE_LOCK_MS = 30_000;
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function renameWithRetry(src, dest) {
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (error) {
      if (
        attempt < 4 &&
        (error?.code === 'EPERM' || error?.code === 'EBUSY' || error?.code === 'EACCES')
      ) {
        Atomics.wait(waitBuffer, 0, 0, 15 * (attempt + 1));
        continue;
      }
      throw error;
    }
  }
}

export class AuthError extends Error {
  constructor(code = -32003, httpStatus = 403, message = '无权访问') {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function sanitizeOwnerId(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new AuthError(-32003, 400, '无效用户标识');
  }
  return id;
}

export function sanitizeSessionId(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new AuthError(-32003, 400, '无效会话标识');
  }
  return id;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function matchesHash(candidate, storedHash) {
  if (typeof storedHash !== 'string' || !HASH_PATTERN.test(storedHash)) {
    return false;
  }

  return crypto.timingSafeEqual(candidate, Buffer.from(storedHash, 'hex'));
}

function normalizeScopes(scopes) {
  if (
    !Array.isArray(scopes) ||
    !scopes.every(
      (scope) =>
        typeof scope === 'string' &&
        (scope === '*' || ALL_SCOPES.includes(scope)),
    )
  ) {
    throw new AuthError(-32003, 400, '无效权限范围');
  }

  return [...new Set(scopes)];
}

function normalizeLabel(label) {
  if (typeof label !== 'string') {
    throw new AuthError(-32003, 400, '无效令牌标签');
  }
  return label;
}

function assertContained(root, target) {
  const relative = path.relative(root, target);

  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new AuthError(-32003, 403, '禁止访问越界路径');
  }

  return target;
}

function lstatIfExists(target) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function assertDirectory(directory, create = false) {
  let stat = lstatIfExists(directory);

  if (!stat && create) {
    try {
      fs.mkdirSync(directory, {
        recursive: directory === DATA_ROOT,
        mode: 0o700,
      });
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
    }

    stat = lstatIfExists(directory);
  }

  if (!stat) {
    return false;
  }

  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new AuthError(-32003, 403, '不安全的数据目录');
  }

  return true;
}

function assertRegularFile(stat) {
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) {
    throw new AuthError(-32003, 403, '不安全的数据文件');
  }
}

function getOwnerDirectory(ownerId, create = false) {
  const owner = sanitizeOwnerId(ownerId);
  const directory = assertContained(
    SESSIONS_ROOT,
    path.resolve(SESSIONS_ROOT, owner),
  );

  if (!assertDirectory(DATA_ROOT, create)) {
    return null;
  }

  if (!assertDirectory(SESSIONS_ROOT, create)) {
    return null;
  }

  if (!assertDirectory(directory, create)) {
    return null;
  }

  const realRoot = fs.realpathSync.native(SESSIONS_ROOT);
  const realDirectory = fs.realpathSync.native(directory);

  assertContained(realRoot, realDirectory);

  if (
    path.dirname(realDirectory) !== realRoot ||
    path.basename(realDirectory) !== owner
  ) {
    throw new AuthError(-32003, 403, '无权访问他人会话');
  }

  return directory;
}

function getSessionFile(directory, sessionId) {
  const id = sanitizeSessionId(sessionId);
  const file = path.resolve(directory, `${id}.json`);

  assertContained(SESSIONS_ROOT, file);
  assertContained(directory, file);

  return file;
}

function readJsonFile(file) {
  const initialStat = lstatIfExists(file);

  if (!initialStat) {
    return undefined;
  }

  assertRegularFile(initialStat);

  let fd;

  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW);

    const stat = fs.fstatSync(fd);
    assertRegularFile(stat);

    const content = fs.readFileSync(fd, 'utf8');
    return JSON.parse(content);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return undefined;
    }

    if (error.code === 'ELOOP') {
      throw new AuthError(-32003, 403, '禁止访问符号链接');
    }

    throw error;
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

function removeIfExists(file) {
  try {
    fs.unlinkSync(file);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
}

function syncDirectory(directory) {
  if (process.platform === 'win32') {
    return;
  }

  let fd;

  try {
    fd = fs.openSync(directory, fs.constants.O_RDONLY | NOFOLLOW);
    fs.fsyncSync(fd);
  } catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EOPNOTSUPP', 'EBADF'].includes(error.code)) {
      throw error;
    }
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }
  }
}

function atomicWriteJson(file, value) {
  const directory = path.dirname(file);
  const existing = lstatIfExists(file);

  if (existing) {
    assertRegularFile(existing);
  }

  const content = `${JSON.stringify(value, null, 2)}\n`;
  const temporaryFile = path.join(
    directory,
    `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(16).toString('hex')}.tmp`,
  );

  let fd;
  let created = false;
  let renamed = false;

  try {
    fd = fs.openSync(
      temporaryFile,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        NOFOLLOW,
      0o600,
    );

    created = true;

    fs.writeFileSync(fd, content, { encoding: 'utf8' });
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    renameWithRetry(temporaryFile, file);
    renamed = true;

    syncDirectory(directory);
  } finally {
    try {
      if (fd !== undefined) {
        fs.closeSync(fd);
      }
    } finally {
      if (created && !renamed) {
        removeIfExists(temporaryFile);
      }
    }
  }
}

function withFileLock(file, operation) {
  const lockFile = `${file}.lock`;
  const deadline = process.hrtime.bigint() + BigInt(LOCK_TIMEOUT_MS) * 1000000n;
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));

  let fd;

  while (fd === undefined) {
    try {
      fd = fs.openSync(
        lockFile,
        fs.constants.O_WRONLY |
          fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          NOFOLLOW,
        0o600,
      );
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }

      const stat = lstatIfExists(lockFile);

      if (stat) {
        assertRegularFile(stat);

        if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
          let reclaim = true;
          try {
            const meta = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
            if (meta && Number.isSafeInteger(meta.pid) && isProcessAlive(meta.pid)) {
              reclaim = false;
            }
          } catch {
            // 损坏的陈旧锁允许回收
          }

          if (reclaim) {
            const tomb = `${lockFile}.stale.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
            try {
              fs.renameSync(lockFile, tomb);
              removeIfExists(tomb);
              continue;
            } catch {
              // 其他进程已先行回收或刚重建新锁
            }
          }
        }
      }

      if (process.hrtime.bigint() >= deadline) {
        const lockError = new Error('数据文件正在使用，请稍后重试');
        lockError.code = 'ELOCKTIMEOUT';
        throw lockError;
      }

      Atomics.wait(waitBuffer, 0, 0, LOCK_RETRY_MS);
    }
  }

  try {
    fs.writeFileSync(
      fd,
      JSON.stringify({
        pid: process.pid,
        createdAt: new Date().toISOString(),
      }),
      'utf8',
    );

    return operation();
  } finally {
    try {
      fs.closeSync(fd);
    } finally {
      removeIfExists(lockFile);
    }
  }
}

function normalizeExpiresAt({ expiresAt, ttlSeconds, ttlMs } = {}) {
  let candidate = null;
  if (expiresAt !== undefined && expiresAt !== null && expiresAt !== '') {
    const ms = typeof expiresAt === 'number' ? expiresAt : Date.parse(String(expiresAt));
    if (!Number.isFinite(ms)) {
      throw new AuthError(-32003, 400, '无效过期时间');
    }
    candidate = ms;
  } else if (ttlMs !== undefined && ttlMs !== null) {
    if (!Number.isFinite(Number(ttlMs)) || Number(ttlMs) <= 0) {
      throw new AuthError(-32003, 400, '无效过期时间');
    }
    candidate = Date.now() + Number(ttlMs);
  } else if (ttlSeconds !== undefined && ttlSeconds !== null) {
    if (!Number.isFinite(Number(ttlSeconds)) || Number(ttlSeconds) <= 0) {
      throw new AuthError(-32003, 400, '无效过期时间');
    }
    candidate = Date.now() + Number(ttlSeconds) * 1000;
  } else {
    const defaultTtl = Number(process.env.XZY_MCP_DEFAULT_TOKEN_TTL_SECONDS || 0);
    if (Number.isFinite(defaultTtl) && defaultTtl > 0) {
      candidate = Date.now() + defaultTtl * 1000;
    }
  }

  if (candidate === null) {
    return null;
  }
  if (candidate <= Date.now()) {
    throw new AuthError(-32003, 400, '过期时间必须晚于当前时间');
  }
  return new Date(candidate).toISOString();
}

function isRecordExpired(record) {
  if (!record?.expiresAt) {
    return false;
  }
  const ms = Date.parse(record.expiresAt);
  return !Number.isFinite(ms) || ms <= Date.now();
}

function validateTokenRecord(record) {
  if (
    !isRecord(record) ||
    typeof record.id !== 'string' ||
    !ID_PATTERN.test(record.id) ||
    typeof record.tokenHash !== 'string' ||
    !HASH_PATTERN.test(record.tokenHash) ||
    typeof record.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(record.createdAt)) ||
    typeof record.revoked !== 'boolean'
  ) {
    throw new Error('令牌存储数据格式无效');
  }

  if (
    record.expiresAt !== undefined &&
    record.expiresAt !== null &&
    (typeof record.expiresAt !== 'string' || !Number.isFinite(Date.parse(record.expiresAt)))
  ) {
    throw new Error('令牌存储数据格式无效');
  }

  return {
    id: record.id,
    tokenHash: record.tokenHash,
    userId: sanitizeOwnerId(record.userId),
    label: normalizeLabel(record.label),
    scopes: normalizeScopes(record.scopes),
    createdAt: record.createdAt,
    expiresAt: record.expiresAt ?? null,
    revoked: record.revoked,
    issueKey: typeof record.issueKey==='string'?record.issueKey:'',
  };
}

function readTokenRecords() {
  if (!assertDirectory(DATA_ROOT)) {
    return [];
  }

  const records = readJsonFile(TOKENS_FILE);

  if (records === undefined) {
    return [];
  }

  if (!Array.isArray(records)) {
    throw new Error('令牌存储数据格式无效');
  }

  const ids = new Set();
  const hashes = new Set();

  return records.map((record) => {
    const validated = validateTokenRecord(record);

    if (ids.has(validated.id) || hashes.has(validated.tokenHash)) {
      throw new Error('令牌存储包含重复记录');
    }

    ids.add(validated.id);
    hashes.add(validated.tokenHash);

    return validated;
  });
}

export function issueToken({
  userId,
  label = '',
  scopes = ALL_SCOPES,
  expiresAt,
  ttlSeconds,
  ttlMs,
  operationId,
} = {}) {
  const owner = sanitizeOwnerId(userId);
  const tokenLabel = normalizeLabel(label);
  const tokenScopes = normalizeScopes(scopes);
  const normalizedExpiresAt = normalizeExpiresAt({ expiresAt, ttlSeconds, ttlMs });

  assertDirectory(DATA_ROOT, true);

  return withFileLock(TOKENS_FILE, () => {
    const records = readTokenRecords();

    const issueKey=operationKey(operationId);
    if(issueKey && records.some(r=>r.userId===owner && r.issueKey===issueKey)){
      throw problem('该操作已签发，请核对列表后再决定是否重新签发');
    }
    let id;
    let token;
    let tokenHash;

    do {
      id = `tok_${crypto.randomBytes(16).toString('hex')}`;
    } while (records.some((record) => record.id === id));

    do {
      token = `xzy_tok_${crypto.randomBytes(24).toString('base64url')}`;
      tokenHash = sha256(token).toString('hex');
    } while (records.some((record) => record.tokenHash === tokenHash));

    const createdAt = new Date().toISOString();

    const record = {
      id,
      tokenHash,
      issueKey,
      userId: owner,
      label: tokenLabel,
      scopes: tokenScopes,
      createdAt,
      expiresAt: normalizedExpiresAt,
      revoked: false,
    };

    records.push(record);

    atomicWriteJson(TOKENS_FILE, records);

    return {
      id,
      token,
      userId: owner,
      label: tokenLabel,
      scopes: [...tokenScopes],
      createdAt,
      expiresAt: normalizedExpiresAt,
    };
  });
}

export function listTokens() {
  return readTokenRecords().map((record) => ({
    id: record.id,
    userId: record.userId,
    label: record.label,
    scopes: [...record.scopes],
    createdAt: record.createdAt,
    expiresAt: record.expiresAt ?? null,
    revoked: record.revoked,
  }));
}

export function revokeToken(id) {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    return false;
  }

  if (!assertDirectory(DATA_ROOT)) {
    return false;
  }

  return withFileLock(TOKENS_FILE, () => {
    const records = readTokenRecords();
    const record = records.find((entry) => entry.id === id);

    if (!record || record.revoked) {
      return false;
    }

    record.revoked = true;
    atomicWriteJson(TOKENS_FILE, records);

    return true;
  });
}

function normalizeStaticToken(token, configuration) {
  if (
    typeof token !== 'string' ||
    token.length === 0 ||
    !TOKEN_PATTERN.test(token)
  ) {
    throw new Error('静态令牌格式无效');
  }

  let config;

  if (typeof configuration === 'string') {
    config = { userId: configuration };
  } else if (isRecord(configuration)) {
    config = configuration;
  } else {
    throw new Error('静态令牌配置无效');
  }

  const tokenHash = sha256(token).toString('hex');
  const userId = sanitizeOwnerId(config.userId);
  const scopes = normalizeScopes(
    config.scopes === undefined ? ALL_SCOPES : config.scopes,
  );
  const label = normalizeLabel(
    config.label === undefined ? '' : config.label,
  );

  if (config.revoked !== undefined && typeof config.revoked !== 'boolean') {
    throw new Error('静态令牌吊销状态无效');
  }

  let expiresAt = null;
  if (config.expiresAt !== undefined && config.expiresAt !== null) {
    if (typeof config.expiresAt !== 'string' || !Number.isFinite(Date.parse(config.expiresAt))) {
      throw new Error('静态令牌过期时间无效');
    }
    expiresAt = config.expiresAt;
  }

  const id =
    config.id === undefined
      ? `static_${tokenHash.slice(0, 24)}`
      : config.id;

  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    throw new Error('静态令牌标识无效');
  }

  return {
    id,
    tokenHash,
    userId,
    label,
    scopes,
    expiresAt,
    revoked: config.revoked === true,
  };
}

function readStaticTokens() {
  const raw = process.env.XZY_MCP_STATIC_TOKENS;

  if (!raw || !raw.trim()) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw);
    const records = [];

    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (typeof entry === 'string') {
          records.push(
            normalizeStaticToken(entry, {
              userId: DEFAULT_LOCAL_OWNER,
            }),
          );
        } else if (isRecord(entry)) {
          records.push(normalizeStaticToken(entry.token, entry));
        } else {
          throw new Error('静态令牌数组格式无效');
        }
      }
    } else if (isRecord(parsed)) {
      for (const [token, configuration] of Object.entries(parsed)) {
        records.push(normalizeStaticToken(token, configuration));
      }
    } else {
      throw new Error('静态令牌配置格式无效');
    }

    const ids = new Set();
    const hashes = new Set();

    for (const record of records) {
      if (ids.has(record.id) || hashes.has(record.tokenHash)) {
        throw new Error('静态令牌配置包含重复记录');
      }

      ids.add(record.id);
      hashes.add(record.tokenHash);
    }

    return records;
  } catch {
    // 配置异常时拒绝所有静态令牌，不泄露配置内容。
    return [];
  }
}

export function authenticateBearer(authHeader) {
  if (
    typeof authHeader !== 'string' ||
    authHeader.includes('\r') ||
    authHeader.includes('\n')
  ) {
    return null;
  }

  const match = /^[ \t]*Bearer[ \t]+([A-Za-z0-9._~+/-]+=*)[ \t]*$/i.exec(
    authHeader,
  );

  if (!match) {
    return null;
  }

  const candidate = sha256(match[1]);

  let storedRecords;

  try {
    storedRecords = readTokenRecords();
  } catch {
    // 存储不可用或损坏时禁止绕过吊销状态。
    return null;
  }

  const staticRecords = readStaticTokens();

  let matchedRecord = null;
  let source = null;
  let matchCount = 0;
  let revoked = false;

  for (const record of storedRecords) {
    const matched = matchesHash(candidate, record.tokenHash);

    if (matched) {
      matchCount += 1;
      revoked ||= record.revoked;
      matchedRecord = record;
      source = 'store';
    }
  }

  for (const record of staticRecords) {
    const matched = matchesHash(candidate, record.tokenHash);

    if (matched) {
      matchCount += 1;
      revoked ||= record.revoked;
      matchedRecord = record;
      source = 'static';
    }
  }

  if (matchCount !== 1 || revoked || !matchedRecord || isRecordExpired(matchedRecord)) {
    return null;
  }

  return {
    userId: matchedRecord.userId,
    scopes: [...matchedRecord.scopes],
    tokenId: matchedRecord.id,
    label: matchedRecord.label,
    expiresAt: matchedRecord.expiresAt ?? null,
    source,
  };
}

export function isTokenActive(tokenId, source) {
  if (typeof tokenId !== 'string' || !ID_PATTERN.test(tokenId)) {
    return false;
  }
  try {
    const records = source === 'static' ? readStaticTokens() : readTokenRecords();
    const rec = records.find((entry) => entry.id === tokenId);
    if (!rec || rec.revoked || isRecordExpired(rec)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function hasScope(auth, scope) {
  return (
    typeof scope === 'string' &&
    scope.length > 0 &&
    Array.isArray(auth?.scopes) &&
    (auth.scopes.includes(scope) || auth.scopes.includes('*'))
  );
}

export function requireScope(auth, scope) {
  if (!hasScope(auth, scope)) {
    throw new AuthError(-32003, 403, '缺少权限: ' + scope);
  }
}

export function requireSessionOwner(session, userId) {
  if (
    !session ||
    typeof userId !== 'string' ||
    !ID_PATTERN.test(userId) ||
    session.ownerId !== userId
  ) {
    throw new AuthError(-32003, 403, '无权访问他人会话');
  }
}

function normalizeSessionText(value, fallback = '') {
  if (value === undefined || value === null) {
    return fallback;
  }

  if (typeof value !== 'string') {
    throw new AuthError(-32003, 400, '无效会话内容');
  }

  return value;
}

function validateSessionData(data, ownerId, sessionId) {
  requireSessionOwner(data, ownerId);

  if (
    !isRecord(data) ||
    data.id !== sessionId ||
    typeof data.title !== 'string' ||
    typeof data.category !== 'string' ||
    typeof data.subCategory !== 'string' ||
    typeof data.sessionSummary !== 'string' ||
    !Array.isArray(data.messages) ||
    typeof data.createdAt !== 'string' ||
    typeof data.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(data.createdAt)) ||
    !Number.isFinite(Date.parse(data.updatedAt))
  ) {
    throw new Error('会话存储数据格式无效');
  }

  for (const message of data.messages) {
    if (
      !isRecord(message) ||
      !['user', 'assistant'].includes(message.role) ||
      typeof message.content !== 'string'
    ) {
      throw new Error('会话消息格式无效');
    }
  }

  return {
    id: data.id,
    ownerId: data.ownerId,
    title: data.title,
    category: data.category,
    subCategory: data.subCategory,
    sessionSummary: data.sessionSummary,
    messages: data.messages,
    receipts: Array.isArray(data.receipts)?data.receipts:[],
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

function readSessionFile(file, ownerId, sessionId) {
  const data = readJsonFile(file);

  if (data === undefined) {
    return null;
  }

  return validateSessionData(data, ownerId, sessionId);
}

function generateSessionId() {
  return `s_${Date.now()}_${crypto.randomBytes(12).toString('hex')}`;
}

function defaultSessionTitle(userMessage) {
  const text = userMessage.trim().replace(/\s+/gu, ' ');

  if (!text) {
    return '新会话';
  }

  return Array.from(text).slice(0, 40).join('');
}

export function createOrAppendSession({
  ownerId,
  sessionId,
  userMessage,
  assistantMessage,
  reservation,
  title,
  category,
  subCategory,
  sessionSummary,
} = {}) {
  const owner = sanitizeOwnerId(ownerId);
  const automaticId = sessionId === undefined || sessionId === null;

  let id = automaticId
    ? generateSessionId()
    : sanitizeSessionId(sessionId);

  const userContent = normalizeSessionText(userMessage);
  const assistantContent = normalizeSessionText(assistantMessage);

  if (!userContent.trim() || !assistantContent.trim()) throw problem('本轮回答不完整，未保存',502,-32010);
  const directory = getOwnerDirectory(owner, true);

  for (;;) {
    const file = getSessionFile(directory, id);

    const result = withFileLock(file, () => {
      const existing = readSessionFile(file, owner, id);

      const lease=readJsonFile(file+'.turn');
      if (reservation) {
        if (lease?.nonce!==reservation.nonce || (existing?.messages.length||0)!==reservation.expected) {
          throw problem('对话已经更新，未覆盖已有内容');
        }
      } else if (lease && processAlive(lease.pid)) throw problem('上一条还在处理中，请稍候');
      if (automaticId && existing) {
        return null;
      }

      if (existing) {
        requireSessionOwner(existing, owner);
      }

      const now = new Date().toISOString();
      const messages = existing ? [...existing.messages] : [];

      if (userMessage !== undefined && userMessage !== null) {
        messages.push({
          role: 'user',
          content: userContent,
          createdAt: now,
        });
      }

      if (assistantMessage !== undefined && assistantMessage !== null) {
        messages.push({
          role: 'assistant',
          content: assistantContent,
          createdAt: now,
        });
      }

      const session = {
        id,
        ownerId: owner,
        title: normalizeSessionText(
          title,
          existing?.title ?? defaultSessionTitle(userContent),
        ),
        category: normalizeSessionText(
          category,
          existing?.category ?? '',
        ),
        subCategory: normalizeSessionText(
          subCategory,
          existing?.subCategory ?? '',
        ),
        sessionSummary: normalizeSessionText(
          sessionSummary,
          existing?.sessionSummary ?? '',
        ),
        messages,
        receipts:[...(existing?.receipts||[]),...(reservation?.receipt?[reservation.receipt]:[])],
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      atomicWriteJson(file, session);
      delete session.receipts;
      return session;
    });

    if (result !== null) {
      return result;
    }

    id = generateSessionId();
  }
}

export function listUserSessions(ownerId, limit = 30) {
  const owner = sanitizeOwnerId(ownerId);

  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new AuthError(-32003, 400, '无效会话数量限制');
  }

  if (limit === 0) {
    return [];
  }

  const directory = getOwnerDirectory(owner);

  if (!directory) {
    return [];
  }

  let entries;

  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  const sessions = [];

  for (const entry of entries) {
    if (
      !entry.isFile() ||
      entry.isSymbolicLink() ||
      !entry.name.endsWith('.json')
    ) {
      continue;
    }

    const id = entry.name.slice(0, -5);

    if (!ID_PATTERN.test(id)) {
      continue;
    }

    const file = getSessionFile(directory, id);
    let data;
    try {
      data = readSessionFile(file, owner, id);
    } catch (error) {
      if (error instanceof SyntaxError) {
        auditFailure('session.unreadable',error);
        continue;
      }
      throw error;
    }

    if (!data) {
      continue;
    }

    requireSessionOwner(data, owner);

    sessions.push({
      id: data.id,
      title: data.title,
      category: data.category,
      subCategory: data.subCategory,
      messageCount: data.messages.length,
      updatedAt: data.updatedAt,
    });
  }

  sessions.sort((a, b) => {
    const difference = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

    if (difference !== 0) {
      return difference;
    }

    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return sessions.slice(0, limit);
}

export function readUserSession(ownerId, sessionId) {
  const owner = sanitizeOwnerId(ownerId);
  const id = sanitizeSessionId(sessionId);
  const directory = getOwnerDirectory(owner);

  if (!directory) {
    return null;
  }

  const file = getSessionFile(directory, id);
  const session = readSessionFile(file, owner, id);

  if (!session) {
    return null;
  }

  requireSessionOwner(session, owner);
  delete session.receipts;
  return session;
}

// The session lock is held for a filesystem transition only. The claim is
// reclaimable after a worker exits, and cannot be committed by a stale holder.
export function beginSessionTurn({ ownerId,sessionId,operationId,query,intent,expectedMessages }) {
  const owner=sanitizeOwnerId(ownerId);
  const key=operationKey(operationId);
  const digest=fingerprint(intent??[query]);
  const id=sessionId?sanitizeSessionId(sessionId):(key?'s_'+fingerprint([owner,key]).slice(0,42):generateSessionId());
  const file=getSessionFile(getOwnerDirectory(owner,true),id);
  const lease=file+'.turn';
  const nonce=crypto.randomUUID();
  const start=withFileLock(file,()=>{
    const session=readSessionFile(file,owner,id);
    if(sessionId && !session) throw new AuthError(-32003,403,'无法读取这段对话');
    const receipt=checkOperation(session?.receipts,key,digest);
    if(receipt) return {replay:receipt.result};
    const expected=session?.messages.length||0;
    if (expectedMessages!==undefined && expectedMessages!==expected) throw problem('对话已更新，请重新打开');
    const prior=readJsonFile(lease);
    if (prior && processAlive(prior.pid) && Date.now()-prior.at<20*60*1000) throw problem('上一条还在处理中，请稍候');
    atomicWriteJson(lease,{pid:process.pid,nonce,at:Date.now()});
    return {session,expected};
  });
  if (start.replay) return {id,replay:start.replay,close(){}};
  let closed=false;
  return {
    id,session:start.session,
    commit(reply,fields,result){
      if (closed) throw problem('这次回答已结束');
      const saved={...result,sessionId:id};
      createOrAppendSession({ownerId:owner,sessionId:id,userMessage:query,assistantMessage:reply,...fields,
        reservation:{nonce,expected:start.expected,receipt:key?{key,digest,result:saved}:null}});
      return saved;
    },
    close(){
      if (closed) return;
      closed=true;
      try {
        withFileLock(file,()=>{
          if (readJsonFile(lease)?.nonce===nonce)removeIfExists(lease);
        });
      } catch(err){ auditFailure('session.release',err); }
    }
  };
}

