// 许知言 MCP stdio 入口（零第三方依赖）
// 默认复用服务端统一 mcp_core.mjs（本地单用户），
// 若配置 XZY_MCP_REMOTE_URL 与 XZY_MCP_TOKEN，则作为远程 Streamable HTTP /mcp 的透明 stdio 桥接。
// 自动更新仅由主服务启动与 CLI 命令执行，MCP 进程不触发更新。
import readline from 'node:readline';
import {recoverInterruptedJobs} from './analyzer.mjs';
import { handleMcpRpcMessage } from './mcp_core.mjs';
import { ALL_SCOPES, DEFAULT_LOCAL_OWNER } from './auth_store.mjs';

const REMOTE_URL = String(process.env.XZY_MCP_REMOTE_URL || '').trim();
const REMOTE_TOKEN = String(process.env.XZY_MCP_TOKEN || '').trim();
let remoteSessionId = null;

const LOCAL_AUTH = {
  userId: String(process.env.XZY_MCP_LOCAL_USER || DEFAULT_LOCAL_OWNER).trim() || DEFAULT_LOCAL_OWNER,
  scopes: ALL_SCOPES,
  tokenId: 'stdio-local',
  label: 'local-stdio',
  source: 'local'
};

function sendJson(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function sendError(id, code, message) {
  sendJson({ jsonrpc: '2.0', id, error: { code, message } });
}

async function forwardRemote(msg) {
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream'
  };
  if (REMOTE_TOKEN) headers['Authorization'] = `Bearer ${REMOTE_TOKEN}`;
  if (remoteSessionId) headers['Mcp-Session-Id'] = remoteSessionId;
  const res = await fetch(REMOTE_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(msg)
  });
  const sid = res.headers.get('mcp-session-id');
  if (sid) remoteSessionId = sid;
  if (res.status === 202 || res.status === 204) return null;
  const txt = await res.text();
  if (!res.ok) {
    throw new Error(`远端 MCP HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }
  return txt ? JSON.parse(txt) : null;
}

if(!REMOTE_URL) recoverInterruptedJobs();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return sendError(null, -32700, 'Parse error');
  }
  try {
    const resp = REMOTE_URL
      ? await forwardRemote(req)
      : await handleMcpRpcMessage(req, LOCAL_AUTH);
    if (resp) sendJson(resp);
  } catch (err) {
    if (req && req.id !== undefined) {
      sendError(req.id, err?.code || -32000, err?.message || String(err));
    }
  }
});
