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

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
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
    if (json && json.ok === false) {
      return { ok: false, provider: 'official', status: res.status, latencyMs, error: '官方服务当前不可用' };
    }
    return { ok: true, provider: 'official', status: res.status, latencyMs, version: json?.version || null };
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
  signal,
  timeoutMs = 105000
} = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) throw new Error('问题不能为空');

  const safeHistory = normalizeOfficialHistory(history);
  const safeSummary = String(sessionSummary || '').slice(0, 12000);

  // 严格仅发送官方接口允许的 5 个字段
  const payload = {
    query: cleanQuery,
    mode: 'deep',
    chat_mode: false,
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
    if (res.status === 429) {
      throw new Error('许知言官方服务当前较忙，请稍候重试，或在右上角切换到自定义 API');
    }
    if (res.status >= 500) {
      throw new Error(`许知言官方服务暂时不可用（HTTP ${res.status}），请稍后重试或切换到自定义 API`);
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`官方接口请求失败（HTTP ${res.status}）：${txt.slice(0, 120)}`);
    }
    const json = await res.json();
    if (!json || typeof json !== 'object') {
      throw new Error('官方接口返回格式异常');
    }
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
    (envFallback ? (process.env.XZY_LLM_ENDPOINT || process.env.XZY_ASTRA_ENDPOINT || process.env.OPENAI_BASE_URL || '') : '')
  ).trim();
  if (!endpoint && provider === 'custom' && envFallback && process.env.OPENAI_API_KEY) {
    if (protocol === 'openai') endpoint = 'https://api.openai.com/v1/chat/completions';
    else if (protocol === 'openai-responses') endpoint = 'https://api.openai.com/v1/responses';
  }

  const apiKey = String(
    src?.apiKey ??
    (envFallback ? (process.env.XZY_LLM_API_KEY || process.env.OPENAI_API_KEY || '') : '')
  ).trim();

  const model = String(
    src?.model ??
    (envFallback ? (process.env.XZY_LLM_MODEL || process.env.XZY_ASTRA_MODEL || '') : '')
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

  const customHeaders = {};
  if (isPlainObject(src?.customHeaders)) {
    for (const [k, v] of Object.entries(src.customHeaders)) {
      const key = String(k || '').trim();
      if (!key || v === undefined || v === null) continue;
      customHeaders[key] = String(v);
    }
  }

  const extraBody = isPlainObject(src?.extraBody) ? { ...src.extraBody } : {};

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

export function resolveProtocolEndpoint(rawEndpoint, protocol, model, stream = false) {
  let base = String(rawEndpoint || '').trim();
  if (!base) {
    if (protocol === 'openai') return 'https://api.openai.com/v1/chat/completions';
    if (protocol === 'openai-responses') return 'https://api.openai.com/v1/responses';
    if (protocol === 'anthropic') return 'https://api.anthropic.com/v1/messages';
    if (protocol === 'gemini') {
      const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || 'gemini-2.0-flash')}:${action}`;
    }
    return '';
  }

  base = base.replace(/\/+$/, '');
  const lower = base.toLowerCase();

  if (protocol === 'openai') {
    if (lower.endsWith('/chat/completions')) return base;
    return `${base}/chat/completions`;
  }
  if (protocol === 'openai-responses') {
    if (lower.endsWith('/responses')) return base;
    return `${base}/responses`;
  }
  if (protocol === 'anthropic') {
    if (lower.endsWith('/messages')) return base;
    if (/\/v1$/i.test(base)) return `${base}/messages`;
    return `${base}/v1/messages`;
  }
  if (protocol === 'gemini') {
    if (lower.includes(':generatecontent') || lower.includes(':streamgeneratecontent')) return base;
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const encModel = encodeURIComponent(model || 'gemini-2.0-flash');
    if (/\/v\d+(?:beta|alpha)?$/i.test(base)) {
      return `${base}/models/${encModel}:${action}`;
    }
    if (/\/models\/[^/?#]+$/i.test(base)) {
      return `${base}:${action}`;
    }
    return `${base}/v1beta/models/${encModel}:${action}`;
  }
  return base;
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
  const url = resolveProtocolEndpoint(config.endpoint, config.protocol, config.model, stream);
  if (!url) throw new Error('请先填写自定义 API 接口地址');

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
  // 自定义请求头后置合并（允许用户覆盖任意头）
  for (const [k, v] of Object.entries(config.customHeaders || {})) {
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
      signal: ctrl.signal
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`模型服务 HTTP ${res.status}: ${txt.slice(0, 200)}`);
    }
    const json = await res.json();
    const text = extractTextFromJsonResponse(json, reqSpec.protocol);
    if (!text) throw new Error('模型未返回有效文本内容');
    return text;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export async function streamCustomLlm(messages, rawConfig, { signal, defaultMaxTokens = 4096, onDelta } = {}) {
  const reqSpec = buildCustomRequest(messages, rawConfig, { stream: true, defaultMaxTokens });
  const res = await fetch(reqSpec.url, {
    method: 'POST',
    headers: reqSpec.headers,
    body: JSON.stringify(reqSpec.body),
    signal
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`模型服务 HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }

  const ct = String(res.headers.get('content-type') || '').toLowerCase();
  if (!res.body || ct.includes('application/json')) {
    const json = await res.json();
    const text = extractTextFromJsonResponse(json, reqSpec.protocol);
    if (text && typeof onDelta === 'function') onDelta(text);
    return text;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let full = '';
  let curEvent = '';

  const processLine = rawLine => {
    const line = rawLine.trim();
    if (!line) {
      curEvent = '';
      return;
    }
    if (line.startsWith('event:')) {
      curEvent = line.slice(6).trim();
      return;
    }
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let obj;
    try { obj = JSON.parse(payload); } catch { return; }
    const delta = extractDeltaFromSseEvent(curEvent, obj, reqSpec.protocol);
    if (delta) {
      full += delta;
      if (typeof onDelta === 'function') onDelta(delta);
    }
  };

  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const l of lines) processLine(l);
    }
    if (buf.trim()) processLine(buf);
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return full;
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
      error: cleanText(err?.message || String(err)).slice(0, 240)
    };
  }
}
