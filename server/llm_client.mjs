import { problem } from './store_io.mjs';
import dns from 'node:dns';
import net from 'node:net';

// 许知言统一后端与自定义 API 适配层（零第三方依赖）
// 默认走许知言官方服务器桌面公开接口（免密钥、无需小程序环境）；
// 切换到自定义 API 时，支持 OpenAI 兼容 / OpenAI Responses / Anthropic / Gemini 四种协议及全量自由参数。

export const OFFICIAL_TERMINAL_ENDPOINT = (
  process.env.XZY_OFFICIAL_ENDPOINT || 'https://swwdjx.top/advisor/api/terminal'
).trim();
export const OFFICIAL_HEALTH_ENDPOINT = (
  process.env.XZY_OFFICIAL_HEALTH_ENDPOINT || 'https://swwdjx.top/advisor/api/health'
).trim();

const SUPPORTED_PROTOCOLS = new Set(['openai', 'openai-responses', 'anthropic', 'gemini']);
const SUPPORTED_AUTH_MODES = new Set(['auto', 'bearer', 'x-api-key', 'none']);

function cleanText(s) {
  return String(s ?? '').replace(/纺锤|spindle/gi, '知识星图');
}

function redactSecretText(s) {
  return cleanText(s)
    .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi, '$1***:***@')
    .replace(/((?:api[_-]?key|x-api-key|x-goog-api-key|authorization|token|cookie|password)\s*[:=]\s*)(?:bearer\s+)?[^\s,;'"}\]]+/gi, '$1***')
    .replace(/\b(?:oc_sk_|sk-)[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, '***');
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeExtraBody(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (UNSAFE_OBJECT_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * 严格对齐官方 /advisor/api/terminal 协议：
 * - 最多 6 条历史消息，且必须偶数条（成对 user/assistant）
 * - user / assistant 严格交替，仅含 { role, content }
 * - 每条 content <= 3000 字符
 */
export function normalizeOfficialHistory(history) {
  if (!Array.isArray(history)) return [];
  const pairs = [];
  let expectRole = 'user';
  let pendingUser = null;

  for (const item of history) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role;
    const raw = typeof item.content === 'string' ? item.content.trim() : '';
    if (!raw) continue;
    const content = raw.length > 3000 ? raw.slice(0, 3000) : raw;

    if (expectRole === 'user') {
      if (role === 'user') {
        pendingUser = { role: 'user', content };
        expectRole = 'assistant';
      }
    } else {
      if (role === 'assistant' && pendingUser) {
        pairs.push(pendingUser, { role: 'assistant', content });
        pendingUser = null;
        expectRole = 'user';
      } else if (role === 'user') {
        pendingUser = { role: 'user', content };
        expectRole = 'assistant';
      }
    }
  }
  return pairs.length > 6 ? pairs.slice(-6) : pairs;
}

export async function checkOfficialHealth(timeoutMs = 6000) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(OFFICIAL_HEALTH_ENDPOINT, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: ctrl.signal
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return { ok: false, provider: 'official', status: res.status, latencyMs, error: `官方服务状态异常（HTTP ${res.status}）` };
    }
    const json = await res.json().catch(() => null);
    if (!json || json.ok!==true) {
      return { ok: false, provider: 'official', status: res.status, latencyMs, error: '官方服务当前不可用' };
    }
    return { ok:true,provider:'official',status:res.status,latencyMs,version:json.version||null,
      modes:Array.isArray(json.terminalModes)?json.terminalModes:['deep'] };
  } catch (err) {
    return {
      ok: false,
      provider: 'official',
      latencyMs: Date.now() - started,
      error: err?.name === 'AbortError' ? '连接官方服务超时' : `无法连接官方服务：${err?.message || err}`
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function callOfficialTerminal({
  query,
  history = [],
  sessionSummary = '',
  chatMode = false,
  signal,
  timeoutMs = 105000
} = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) throw new Error('问题不能为空');

  if (Array.from(cleanQuery).length > 20000) throw problem('问题和材料超过单次长度，请精简后重试',413,-32602);
  const safeHistory = normalizeOfficialHistory(history);
  const safeSummary = String(sessionSummary || '').slice(0, 12000);

  // 严格仅发送官方接口允许的 5 个字段
  const payload = {
    query: cleanQuery,
    mode: chatMode ? 'chat' : 'deep',
    chat_mode: Boolean(chatMode),
    history: safeHistory,
    session_summary: safeSummary
  };

  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    const res = await fetch(OFFICIAL_TERMINAL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    if (res.status === 429) throw problem('请求较多，请稍后再试',429,-32029);
    if (res.status === 400 && chatMode) throw problem('当前服务未启用简聊，请切换深度模式',400,-32602);
    if (!res.ok) throw problem('回答服务暂时不可用，请稍后重试',502,-32010);
    const json = await res.json();
    if (!json || typeof json.reply!=='string' || !json.reply.trim()) throw problem('没有收到有效回答',502,-32010);
    return json;
  } catch (err) {
    if (signal?.aborted) throw err;
    if (err?.name === 'AbortError') {
      throw new Error('等待许知言官方服务响应超时，请稍后重试或切换到自定义 API');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export function normalizeLlmConfig(rawConfig, envFallback = true) {
  const src = isPlainObject(rawConfig) ? rawConfig : null;
  let provider = 'official';
  if (src?.provider === 'custom') provider = 'custom';
  else if (!src && envFallback && String(process.env.XZY_PROVIDER || '').trim().toLowerCase() === 'custom') {
    provider = 'custom';
  }

  const rawProto = String(src?.protocol || (envFallback ? process.env.XZY_LLM_PROTOCOL : '') || 'openai').trim().toLowerCase();
  const protocol = SUPPORTED_PROTOCOLS.has(rawProto) ? rawProto : 'openai';

  let endpoint = String(
    src?.endpoint ??
    (envFallback ? (process.env.XZY_LLM_ENDPOINT || process.env.OPENAI_BASE_URL || '') : '')
  ).trim();
  if (!endpoint && provider === 'custom' && envFallback && process.env.OPENAI_API_KEY) {
    if (protocol === 'openai') endpoint = 'https://api.openai.com/v1/chat/completions';
    else if (protocol === 'openai-responses') endpoint = 'https://api.openai.com/v1/responses';
  }

  const apiKey = String(
    src?.apiKey ??
    (envFallback && !src?.endpoint ? (process.env.XZY_LLM_API_KEY || process.env.OPENAI_API_KEY || '') : '')
  ).trim();

  const model = String(
    src?.model ??
    (envFallback ? (process.env.XZY_LLM_MODEL || '') : '')
  ).trim() || (protocol === 'anthropic' ? 'claude-3-5-sonnet-latest' : protocol === 'gemini' ? 'gemini-2.0-flash' : 'gpt-4o-mini');

  const rawAuth = String(src?.authMode || 'auto').trim().toLowerCase();
  const authMode = SUPPORTED_AUTH_MODES.has(rawAuth) ? rawAuth : 'auto';

  let temperature = null;
  if (src?.temperature !== undefined && src?.temperature !== null && String(src.temperature).trim() !== '') {
    const t = Number(src.temperature);
    if (Number.isFinite(t)) temperature = Math.max(0, Math.min(2, t));
  }

  let maxTokens = null;
  if (src?.maxTokens !== undefined && src?.maxTokens !== null && String(src.maxTokens).trim() !== '') {
    const m = parseInt(src.maxTokens, 10);
    if (Number.isFinite(m) && m > 0) maxTokens = m;
  }

  const rawEffort = String(src?.reasoningEffort || '').trim().toLowerCase();
  const reasoningEffort = ['low', 'medium', 'high', 'max'].includes(rawEffort) ? rawEffort : '';

  const customHeaders = sanitizeCustomHeaders(src?.customHeaders);

  const extraBody = sanitizeExtraBody(src?.extraBody);

  const systemPrompt = String(src?.systemPrompt ?? '').trim();
  const systemPromptMode = src?.systemPromptMode === 'replace' ? 'replace' : 'append';

  return {
    provider,
    protocol,
    endpoint,
    apiKey,
    model,
    authMode,
    temperature,
    maxTokens,
    reasoningEffort,
    customHeaders,
    extraBody,
    systemPrompt,
    systemPromptMode
  };
}

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const BLOCKED_HEADER_NAMES = new Set([
  'host', 'content-length', 'transfer-encoding', 'connection',
  'keep-alive', 'upgrade', 'te', 'trailer', 'expect'
]);

function sanitizeCustomHeaders(rawHeaders) {
  const out = {};
  if (!isPlainObject(rawHeaders)) return out;
  for (const [k, v] of Object.entries(rawHeaders)) {
    const key = String(k || '').trim();
    if (!key || v === undefined || v === null) continue;
    const lower = key.toLowerCase();
    if (!HEADER_NAME_RE.test(key) || BLOCKED_HEADER_NAMES.has(lower) || lower.startsWith('proxy-')) {
      throw new Error(`自定义请求头「${key.slice(0, 32)}」不受允许`);
    }
    const val = String(v);
    if (/[\r\n\0]/.test(key) || /[\r\n\0]/.test(val)) {
      throw new Error(`自定义请求头「${key.slice(0, 32)}」包含非法控制字符`);
    }
    out[key] = val;
  }
  return out;
}

function expandIpv6ToBytes(ip) {
  const raw = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!raw || !raw.includes(':')) return null;

  let headParts = [];
  let tailParts = [];
  if (raw.includes('::')) {
    const halves = raw.split('::');
    if (halves.length !== 2) return null;
    headParts = halves[0] ? halves[0].split(':') : [];
    tailParts = halves[1] ? halves[1].split(':') : [];
  } else {
    headParts = raw.split(':');
  }

  const expandGroup = (parts) => {
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p) return null;
      if (p.includes('.')) {
        if (i !== parts.length - 1 || !net.isIPv4(p)) return null;
        const oct = p.split('.').map(Number);
        out.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
        out.push(parseInt(p, 16));
      }
    }
    return out;
  };

  const h = expandGroup(headParts);
  const t = expandGroup(tailParts);
  if (!h || !t) return null;
  let words;
  if (raw.includes('::')) {
    const missing = 8 - h.length - t.length;
    if (missing < 0) return null;
    words = [...h, ...new Array(missing).fill(0), ...t];
  } else {
    if (h.length !== 8) return null;
    words = h;
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    bytes[i * 2] = (words[i] >> 8) & 0xff;
    bytes[i * 2 + 1] = words[i] & 0xff;
  }
  return bytes;
}

function bytesToIpv4(bytes, offset) {
  return `${bytes[offset]}.${bytes[offset + 1]}.${bytes[offset + 2]}.${bytes[offset + 3]}`;
}

function extractEmbeddedIpv4(bytes) {
  // ::ffff:0:0/96 (IPv4-mapped)
  const first10Zero = bytes.slice(0, 10).every(b => b === 0);
  if (first10Zero && bytes[10] === 0xff && bytes[11] === 0xff) {
    return bytesToIpv4(bytes, 12);
  }
  // ::/96 (IPv4-compatible, excluding :: and ::1)
  if (first10Zero && bytes[10] === 0 && bytes[11] === 0) {
    const isZero = bytes[12] === 0 && bytes[13] === 0 && bytes[14] === 0 && bytes[15] === 0;
    const isLoop = bytes[12] === 0 && bytes[13] === 0 && bytes[14] === 0 && bytes[15] === 1;
    if (!isZero && !isLoop) return bytesToIpv4(bytes, 12);
  }
  // NAT64 64:ff9b::/96
  if (
    bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b &&
    bytes[4] === 0 && bytes[5] === 0 && bytes[6] === 0 && bytes[7] === 0 &&
    bytes[8] === 0 && bytes[9] === 0 && bytes[10] === 0 && bytes[11] === 0
  ) {
    return bytesToIpv4(bytes, 12);
  }
  // NAT64 64:ff9b:1::/48
  if (
    bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b &&
    bytes[4] === 0x00 && bytes[5] === 0x01
  ) {
    return bytesToIpv4(bytes, 12);
  }
  // 6to4 2002::/16
  if (bytes[0] === 0x20 && bytes[1] === 0x02) {
    return bytesToIpv4(bytes, 2);
  }
  return null;
}

export function isAlwaysBlockedIp(ip) {
  const norm = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!norm) return true;
  const ver = net.isIP(norm);
  if (ver === 4) {
    const [a, b] = norm.split('.').map(Number);
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true; // 组播 224.0.0.0/4 与保留 240.0.0.0/4
    return false;
  }
  if (ver === 6) {
    const bytes = expandIpv6ToBytes(norm);
    if (!bytes) return true;
    if (bytes.every(b => b === 0)) return true; // ::/128
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
    if (bytes[0] === 0xff) return true; // ff00::/8 multicast
    // fd00:ec2::254 (AWS IPv6 metadata)
    if (
      bytes[0] === 0xfd && bytes[1] === 0x00 && bytes[2] === 0x0e && bytes[3] === 0xc2 &&
      bytes.slice(4, 14).every(b => b === 0) && bytes[14] === 0x02 && bytes[15] === 0x54
    ) {
      return true;
    }
    const embedded = extractEmbeddedIpv4(bytes);
    if (embedded) return isAlwaysBlockedIp(embedded);
    return false;
  }
  return false;
}

export function isPrivateOrLoopbackIp(ip) {
  const norm = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!norm) return true;
  const ver = net.isIP(norm);
  if (ver === 4) {
    const [a, b] = norm.split('.').map(Number);
    if (a === 127 || a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (ver === 6) {
    const bytes = expandIpv6ToBytes(norm);
    if (!bytes) return true;
    if (bytes.slice(0, 15).every(b => b === 0) && bytes[15] === 1) return true; // ::1/128
    if ((bytes[0] & 0xfe) === 0xfc) return true; // fc00::/7 ULA
    const embedded = extractEmbeddedIpv4(bytes);
    if (embedded) return isPrivateOrLoopbackIp(embedded);
    return false;
  }
  return false;
}

const BLOCKED_META_HOSTS = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.tencentyun.com'
]);

export function validateCustomEndpointUrl(urlStr) {
  const raw = String(urlStr || '').trim();
  if (!raw) throw new Error('请先填写自定义 API 接口地址');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('自定义 API 地址格式无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('自定义 API 地址仅支持 http 或 https 协议');
  }
  if (parsed.username || parsed.password) {
    throw new Error('自定义 API 地址禁止内嵌账号密码');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || BLOCKED_META_HOSTS.has(host)) {
    throw new Error('自定义 API 地址指向受限或元数据网络');
  }
  if (net.isIP(host)) {
    if (isAlwaysBlockedIp(host)) {
      throw new Error('自定义 API 地址指向受限或元数据网络');
    }
    if (process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS === '1' && isPrivateOrLoopbackIp(host)) {
      throw new Error('当前部署环境禁止访问本机或私网 API 地址');
    }
  } else if (
    process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS === '1' &&
    (host === 'localhost' || host.endsWith('.localhost'))
  ) {
    throw new Error('当前部署环境禁止访问本机或私网 API 地址');
  }
  return parsed.href;
}

export async function assertSafeEndpointDns(urlStr) {
  const href = validateCustomEndpointUrl(urlStr);
  const parsed = new URL(href);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (net.isIP(host)) return href;
  const blockLocal = process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS === '1';
  let records = [];
  try {
    records = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    if (blockLocal) {
      throw new Error('自定义 API 域名解析失败，已拒绝连接');
    }
    return href;
  }
  for (const rec of records) {
    const ip = rec?.address || '';
    if (isAlwaysBlockedIp(ip)) {
      throw new Error('自定义 API 域名解析到受限或元数据网络');
    }
    if (blockLocal && isPrivateOrLoopbackIp(ip)) {
      throw new Error('当前部署环境禁止访问解析到本机或私网的 API 域名');
    }
  }
  return href;
}

export function resolveProtocolEndpoint(rawEndpoint, protocol, model, stream = false) {
  let base = String(rawEndpoint || '').trim();
  if (!base) {
    if (protocol === 'openai') return validateCustomEndpointUrl('https://api.openai.com/v1/chat/completions');
    if (protocol === 'openai-responses') return validateCustomEndpointUrl('https://api.openai.com/v1/responses');
    if (protocol === 'anthropic') return validateCustomEndpointUrl('https://api.anthropic.com/v1/messages');
    if (protocol === 'gemini') {
      const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      return validateCustomEndpointUrl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-2.0-flash')}:${action}`);
    }
    return '';
  }

  validateCustomEndpointUrl(base);
  base = base.replace(/\/+$/, '');
  const lower = base.toLowerCase();

  let resolved = base;
  if (protocol === 'openai') {
    resolved = lower.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  } else if (protocol === 'openai-responses') {
    resolved = lower.endsWith('/responses') ? base : `${base}/responses`;
  } else if (protocol === 'anthropic') {
    if (lower.endsWith('/messages')) resolved = base;
    else if (/\/v1$/i.test(base)) resolved = `${base}/messages`;
    else resolved = `${base}/v1/messages`;
  } else if (protocol === 'gemini') {
    if (lower.includes(':generatecontent') || lower.includes(':streamgeneratecontent')) resolved = base;
    else {
      const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      const encModel = encodeURIComponent(model || 'gemini-2.0-flash');
      if (/\/v\d+(?:beta|alpha)?$/i.test(base)) resolved = `${base}/models/${encModel}:${action}`;
      else if (/\/models\/[^/?#]+$/i.test(base)) resolved = `${base}:${action}`;
      else resolved = `${base}/v1beta/models/${encModel}:${action}`;
    }
  }
  return validateCustomEndpointUrl(resolved);
}

function applySystemPrompt(messages, config) {
  const list = Array.isArray(messages)
    ? messages.filter(m => m && typeof m.content === 'string' && m.content.trim())
    : [];
  if (!config.systemPrompt) return list.map(m => ({ role: m.role, content: m.content }));

  if (config.systemPromptMode === 'replace') {
    const rest = list.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content }));
    return [{ role: 'system', content: config.systemPrompt }, ...rest];
  }

  // append 模式
  const out = list.map(m => ({ role: m.role, content: m.content }));
  const lastSysIdx = out.findIndex(m => m.role === 'system');
  if (lastSysIdx >= 0) {
    out[lastSysIdx] = {
      role: 'system',
      content: `${out[lastSysIdx].content}\n\n${config.systemPrompt}`
    };
  } else {
    out.unshift({ role: 'system', content: config.systemPrompt });
  }
  return out;
}

function applyAuthHeader(headers, config) {
  if (!config.apiKey || config.authMode === 'none') return;
  if (config.authMode === 'bearer') {
    headers['Authorization'] = `Bearer ${config.apiKey}`;
    return;
  }
  if (config.authMode === 'x-api-key') {
    headers['x-api-key'] = config.apiKey;
    return;
  }
  // auto
  if (config.protocol === 'anthropic') {
    headers['x-api-key'] = config.apiKey;
  } else if (config.protocol === 'gemini') {
    headers['x-goog-api-key'] = config.apiKey;
  } else {
    headers['Authorization'] = `Bearer ${config.apiKey}`;
  }
}

export function buildCustomRequest(messages, rawConfig, { stream = false, defaultMaxTokens = 4096 } = {}) {
  const config = normalizeLlmConfig(rawConfig, false);
  const url = validateCustomEndpointUrl(resolveProtocolEndpoint(config.endpoint, config.protocol, config.model, stream));

  const finalMsgs = applySystemPrompt(messages, config);
  const maxTokens = config.maxTokens || defaultMaxTokens;
  const headers = {
    'Content-Type': 'application/json',
    'Accept': stream ? 'text/event-stream' : 'application/json'
  };
  applyAuthHeader(headers, config);

  let body;
  if (config.protocol === 'openai') {
    body = {
      model: config.model,
      stream: Boolean(stream),
      max_tokens: maxTokens,
      messages: finalMsgs
    };
    if (config.temperature !== null) body.temperature = config.temperature;
    if (config.reasoningEffort) body.reasoning_effort = config.reasoningEffort;
  } else if (config.protocol === 'openai-responses') {
    const sysParts = finalMsgs.filter(m => m.role === 'system').map(m => m.content);
    const input = finalMsgs
      .filter(m => m.role !== 'system')
      .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
    body = {
      model: config.model,
      stream: Boolean(stream),
      max_output_tokens: maxTokens,
      input
    };
    if (sysParts.length) body.instructions = sysParts.join('\n\n');
    if (config.temperature !== null) body.temperature = config.temperature;
    if (config.reasoningEffort) body.reasoning = { effort: config.reasoningEffort };
  } else if (config.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    const sysParts = finalMsgs.filter(m => m.role === 'system').map(m => m.content);
    const conv = finalMsgs
      .filter(m => m.role !== 'system')
      .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
    body = {
      model: config.model,
      stream: Boolean(stream),
      max_tokens: maxTokens,
      messages: conv
    };
    if (sysParts.length) body.system = sysParts.join('\n\n');
    if (config.temperature !== null) body.temperature = config.temperature;
  } else if (config.protocol === 'gemini') {
    const sysParts = finalMsgs.filter(m => m.role === 'system').map(m => m.content);
    const contents = finalMsgs
      .filter(m => m.role !== 'system')
      .map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));
    const genCfg = { maxOutputTokens: maxTokens };
    if (config.temperature !== null) genCfg.temperature = config.temperature;
    body = { contents, generationConfig: genCfg };
    if (sysParts.length) {
      body.systemInstruction = { parts: [{ text: sysParts.join('\n\n') }] };
    }
  } else {
    throw new Error(`不支持的协议类型：${config.protocol}`);
  }

  // 用户附加参数浅合并（高自由度覆盖）
  if (isPlainObject(config.extraBody) && Object.keys(config.extraBody).length) {
    body = { ...body, ...config.extraBody };
  }
  // 自定义请求头后置合并（大小写不敏感替换同名头，防止拼接双 Authorization）
  for (const [k, v] of Object.entries(config.customHeaders || {})) {
    const lower = k.toLowerCase();
    for (const existingKey of Object.keys(headers)) {
      if (existingKey.toLowerCase() === lower && existingKey !== k) {
        delete headers[existingKey];
      }
    }
    headers[k] = v;
  }

  return { url, headers, body, protocol: config.protocol };
}

function extractTextFromJsonResponse(json, protocol) {
  if (!json || typeof json !== 'object') return '';
  if (protocol === 'openai') {
    const c = json.choices?.[0]?.message?.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map(p => (typeof p === 'string' ? p : p?.text || '')).join('');
    return '';
  }
  if (protocol === 'openai-responses') {
    if (typeof json.output_text === 'string') return json.output_text;
    const out = [];
    for (const item of json.output || []) {
      for (const part of item.content || []) {
        if (typeof part?.text === 'string') out.push(part.text);
      }
    }
    return out.join('');
  }
  if (protocol === 'anthropic') {
    return (json.content || [])
      .filter(b => b?.type === 'text' && typeof b.text === 'string')
      .map(b => b.text)
      .join('');
  }
  if (protocol === 'gemini') {
    return (json.candidates?.[0]?.content?.parts || [])
      .map(p => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
  }
  return '';
}

function extractDeltaFromSseEvent(eventName, obj, protocol) {
  if (!obj || typeof obj !== 'object') return '';
  if (protocol === 'openai') {
    const c = obj.choices?.[0]?.delta?.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map(p => (typeof p === 'string' ? p : p?.text || '')).join('');
    return '';
  }
  if (protocol === 'openai-responses') {
    if ((eventName === 'response.output_text.delta' || obj.type === 'response.output_text.delta') && typeof obj.delta === 'string') {
      return obj.delta;
    }
    return '';
  }
  if (protocol === 'anthropic') {
    if ((eventName === 'content_block_delta' || obj.type === 'content_block_delta') && typeof obj.delta?.text === 'string') {
      return obj.delta.text;
    }
    return '';
  }
  if (protocol === 'gemini') {
    return (obj.candidates?.[0]?.content?.parts || [])
      .map(p => (typeof p?.text === 'string' ? p.text : ''))
      .join('');
  }
  return '';
}

export async function callCustomLlm(messages, rawConfig, { signal, timeoutMs = 180000, defaultMaxTokens = 4096 } = {}) {
  const reqSpec = buildCustomRequest(messages, rawConfig, { stream: false, defaultMaxTokens });
  await assertSafeEndpointDns(reqSpec.url);
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(reqSpec.url, {
      method: 'POST',
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
      redirect: 'error',
      signal: ctrl.signal
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`模型服务 HTTP ${res.status}: ${redactSecretText(txt.slice(0, 200))}`);
    }
    const json = await res.json();
    checkOutcome(json,reqSpec.protocol);
    const text = extractTextFromJsonResponse(json, reqSpec.protocol);
    if (!text?.trim()) throw new Error('模型未返回有效文本内容');
    return text;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function checkOutcome(json, protocol) {
  if (json?.error || json?.type === 'error') throw problem('回答中断，请重试',502,-32010);
  const finish=protocol==='openai' ? json.choices?.[0]?.finish_reason :
    protocol==='anthropic' ? json.stop_reason || json.delta?.stop_reason :
    protocol==='gemini' ? json.candidates?.[0]?.finishReason :
    json.status || json.response?.status;
  if (!finish || finish==='in_progress' || finish==='queued') return false;
  if (['stop','end_turn','stop_sequence','STOP','completed'].includes(finish)) return true;
  throw problem('回答没有完整结束，请重试',502,-32010);
}

export async function streamCustomLlm(messages, rawConfig, {signal,defaultMaxTokens=4096,onDelta,timeoutMs=180000}={}) {
  const spec=buildCustomRequest(messages,rawConfig,{stream:true,defaultMaxTokens});
  await assertSafeEndpointDns(spec.url);
  const ctrl=new AbortController();
  const stop=()=>ctrl.abort();
  if(signal?.aborted) stop();
  else signal?.addEventListener('abort',stop,{once:true});
  const timer=setTimeout(stop,timeoutMs);
  let reader;
  try {
    const res=await fetch(spec.url,{
      method:'POST',headers:spec.headers,body:JSON.stringify(spec.body),redirect:'error',signal:ctrl.signal
    });
    if(!res.ok) throw problem('回答服务暂时不可用，请稍后再试',res.status===429?429:502,-32010);
    const ct=String(res.headers.get('content-type')||'').toLowerCase();
    if(ct.includes('application/json')) {
      const json=await res.json();
      checkOutcome(json,spec.protocol);
      const answer=extractTextFromJsonResponse(json,spec.protocol);
      if(!answer?.trim()) throw problem('没有收到完整回答',502,-32010);
      onDelta?.(answer);
      return answer;
    }
    if(!res.body) throw problem('没有收到完整回答',502,-32010);
    reader=res.body.getReader();
    const decoder=new TextDecoder('utf-8',{fatal:true});
    let buf='',full='',completed=false, event='',data=[];
    function dispatch() {
      const payload=data.join('\n').trim(), kind=event;
      data=[];event='';
      if(['error','response.failed','response.incomplete'].includes(kind)) throw problem('回答中断，请重试',502,-32010);
      if(!payload) return;
      if(payload==='[DONE]'){
        if(spec.protocol==='openai')completed=true;
        return;
      }
      let obj;
      try { obj=JSON.parse(payload); }
      catch { throw problem('回答数据不完整，请重试',502,-32010); }
      if(!obj || typeof obj!=='object' || ['response.incomplete','response.failed'].includes(obj.type)) throw problem('回答中断，请重试',502,-32010);
      const ok=checkOutcome(obj,spec.protocol);
      if (spec.protocol==='openai-responses') {
        if((kind==='response.completed'||obj.type==='response.completed') && obj.response?.status!=='incomplete') completed=true;
      } else if (spec.protocol==='anthropic') {
        if (kind==='message_stop'||obj.type==='message_stop') completed=true;
      } else if (ok) completed=true;
      const d=extractDeltaFromSseEvent(kind,obj,spec.protocol);
      if(d) {full+=d;onDelta?.(d);}
    }
    function line(raw){
      if(!raw.trim()){dispatch();return;}
      if(raw.startsWith('event:')) event=raw.slice(6).trim();
      if(raw.startsWith('data:')) data.push(raw.slice(5).trimStart());
    }
    while(!ctrl.signal.aborted) {
      const {done,value}=await reader.read();
      buf+=decoder.decode(value,{stream:!done});
      const lines=buf.split(/\r?\n/);
      buf=lines.pop()??'';
      for(const l of lines)line(l);
      if(done){if(buf)line(buf);dispatch();break;}
    }
    if(ctrl.signal.aborted || !completed || !full.trim()) throw problem('回答没有完整结束，请重试',502,-32010);
    return full;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',stop);
    if(reader){try{await reader.cancel()}catch{}finally{reader.releaseLock()}}
  }
}


export async function testLlmConfig(rawConfig) {
  const cfg = normalizeLlmConfig(rawConfig, false);
  if (cfg.provider === 'official') {
    return await checkOfficialHealth(6000);
  }

  const started = Date.now();
  try {
    const text = await callCustomLlm(
      [{ role: 'user', content: '回复“ok”' }],
      cfg,
      { timeoutMs: 25000, defaultMaxTokens: 16 }
    );
    return {
      ok: true,
      provider: 'custom',
      protocol: cfg.protocol,
      model: cfg.model,
      latencyMs: Date.now() - started,
      preview: cleanText(text).slice(0, 60)
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'custom',
      protocol: cfg.protocol,
      model: cfg.model,
      latencyMs: Date.now() - started,
      error: redactSecretText(err?.message || String(err)).slice(0, 240)
    };
  }
}
