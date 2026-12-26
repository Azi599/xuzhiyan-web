// 许知言本地后台服务：静态托管 + 自动拉起真实许知言 v3.2.3 Python 内核 + 流式问答 + 深度脉络分析
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKnowledgeIndex } from './kb_index.mjs';
import { createReportJob, listJobs, loadJob, subscribeJob } from './analyzer.mjs';
import { scheduleBackgroundAutoUpdate, readUpdateStatus } from './auto_update.mjs';
import {
  normalizeLlmConfig,
  callOfficialTerminal,
  streamCustomLlm,
  testLlmConfig
} from './llm_client.mjs';
import { handleMcpHttp } from './mcp_http.mjs';
import { DEFAULT_LOCAL_OWNER, createOrAppendSession } from './auth_store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 18790);
const HOST = process.env.HOST || '127.0.0.1';
const ADVISOR_PORT = Number(process.env.XZY_ADVISOR_PORT || 18791);
const ADVISOR_URL = (process.env.XZY_ADVISOR_URL || `http://127.0.0.1:${ADVISOR_PORT}`).replace(/\/+$/, '');

const CATEGORY_HEADER_RE = /^(?:(?:首行照写|首行从这些标记中选一个照写|首行只输出|首行只输出其中一个标记)[：:]?\s*)?\[\[CATEGORY:([^\]\r\n]{1,72})\]\](?:，第二行开始回答。)?\s*/;
const CATEGORY_PREFIX_RE = /^(?:(?:首行照写|首行从这些标记中选一个照写|首行只输出|首行只输出其中一个标记)[：:]?\s*)?\[{1,2}/;

const SUWEN_TAXONOMY = {
  '与自己': {
    '与身体': ['了解', '使用', '维护'],
    '与情绪': ['觉察', '接纳', '调节', '表达'],
    '与欲望': ['觉察', '取舍', '节制', '满足'],
    '与能力': ['获取', '运用', '承受'],
    '与时间': ['获得', '管理', '使用', '失去'],
    '与财富': ['获取', '使用', '维护'],
    '与名誉': ['建立', '维护', '运用', '修复'],
    '与原则': ['建立', '坚持', '变通', '修正'],
    '与信念': ['形成', '坚守', '怀疑', '转变'],
    '与理想': ['建立', '持守', '修正']
  },
  '与亲族': {
    '与父母': ['受教', '分离', '共处', '告别'],
    '与兄弟姐妹': ['共存', '竞争', '独立', '协作'],
    '与亲戚': ['亲近', '援助', '博弈', '疏远'],
    '与配偶': ['结合', '相处', '危机', '修复', '分离'],
    '与子女': ['生育', '抚养', '放手', '共存', '告别'],
    '与动物伙伴': ['迎入', '共处', '分离']
  },
  '与友人': {
    '与恋人': ['吸引', '确立', '相处', '分别'],
    '与朋友': ['结识', '疏远'],
    '与同学': ['结识', '相处', '分别'],
    '与邻居': ['结识', '相处', '疏远'],
    '与同志': ['认同', '加入', '同行', '退出']
  },
  '与合作者': {
    '与教导者': ['拜师', '受教', '超脱', '告别'],
    '与受教者': ['寻觅', '接纳', '传授', '终止'],
    '与共事者': ['加入', '协作', '分离'],
    '与管理者': ['赋权', '服从', '博弈', '脱离'],
    '与被管理者': ['确权', '指挥', '奖惩', '沟通'],
    '与服务者': ['选任', '交办', '验收', '协商'],
    '与被服务者': ['缔约', '履约', '解约']
  },
  '与社会': {
    '与组织': ['加入', '参与', '退出'],
    '与社区': ['融入', '共处', '共建', '离开'],
    '与舆论': ['接收', '表达', '传播', '应对'],
    '与文化': ['接纳', '遵循', '批判', '创造'],
    '与艺术': ['了解', '体验', '参与'],
    '与历史': ['学习', '解释', '评价', '借鉴'],
    '与技术': ['理解', '适应', '运用', '开发']
  },
  '与自然': {
    '与生灵': ['共存', '利用', '管理'],
    '与环境': ['利用', '改造', '保护'],
    '与科学': ['理解', '质疑', '运用']
  },
  '与其它': {
    '与陌生人': ['防卫', '观察', '接近', '求助', '施助'],
    '与敌人': ['备战', '宣战', '交战', '休战'],
    '与AI': ['认识', '使用', '约束', '共存']
  }
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

let advisorChild = null;
let advisorHealthCache = { at: 0, data: null };

function readEnvWithUserFallback(names) {
  for (const name of names) {
    const val = String(process.env[name] || '').trim();
    if (val) return val;
  }
  if (process.platform === 'win32') {
    for (const name of names) {
      try {
        const val = execFileSync('pwsh', [
          '-NoProfile', '-Command',
          `[Environment]::GetEnvironmentVariable("${name}","User")`
        ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (val) return val;
      } catch {}
    }
  }
  return '';
}

function resolveApiKey() {
  return readEnvWithUserFallback(['XZY_LLM_API_KEY', 'OPENAI_API_KEY', 'DSH_VICP_ASTRA_KEY']);
}

function resolveLlmEndpoint() {
  const direct = readEnvWithUserFallback(['XZY_LLM_ENDPOINT', 'XZY_ASTRA_ENDPOINT']);
  if (direct) return direct;
  const base = readEnvWithUserFallback(['OPENAI_BASE_URL']).replace(/\/+$/, '');
  if (base) return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  return readEnvWithUserFallback(['OPENAI_API_KEY']) ? 'https://api.openai.com/v1/chat/completions' : '';
}

function resolveLlmModel() {
  return readEnvWithUserFallback(['XZY_LLM_MODEL', 'XZY_ASTRA_MODEL']) || 'gpt-4o-mini';
}

function findPythonExecutable() {
  const envPy = readEnvWithUserFallback(['XZY_PYTHON']);
  if (envPy && fs.existsSync(envPy)) return envPy;
  const candidates = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    try {
      const out = execFileSync(cmd, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (out && !/WindowsApps/i.test(out)) return out;
    } catch {}
  }
  return null;
}

function startAdvisorBridge() {
  if (process.env.XZY_DISABLE_ADVISOR === '1') return;
  const script = path.join(__dirname, 'xzy_advisor_bridge.py');
  if (!fs.existsSync(script)) return;
  const py = findPythonExecutable();
  if (!py) {
    console.warn('[report_server] 未检测到可用 Python 3，将以内置全图与计算内核模式运行');
    return;
  }
  const env = { ...process.env, XZY_ADVISOR_PORT: String(ADVISOR_PORT), PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
  const key = resolveApiKey();
  const endpoint = resolveLlmEndpoint();
  const model = resolveLlmModel();
  if (key) env.XZY_LLM_API_KEY = key;
  if (endpoint) env.XZY_LLM_ENDPOINT = endpoint;
  if (model) env.XZY_LLM_MODEL = model;
  const caritasRoot = readEnvWithUserFallback(['XZY_CARITAS_ROOT']);
  if (caritasRoot && !env.XZY_CARITAS_ROOT) env.XZY_CARITAS_ROOT = caritasRoot;
  const extraPy = readEnvWithUserFallback(['XZY_EXTRA_PYTHONPATH']);
  if (extraPy && !env.XZY_EXTRA_PYTHONPATH) env.XZY_EXTRA_PYTHONPATH = extraPy;

  try {
    advisorChild = spawn(py, ['-u', script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    advisorChild.stdout?.on('data', d => {
      const line = d.toString('utf8').trim();
      if (line) console.log(line);
      advisorHealthCache.at = 0;
    });
    advisorChild.stderr?.on('data', d => {
      const line = d.toString('utf8').trim();
      if (line) console.error('[advisor-bridge]', line);
    });
    advisorChild.on('exit', code => {
      console.log(`[report_server] advisor bridge exited (code=${code})`);
      advisorChild = null;
      advisorHealthCache.at = 0;
    });
  } catch (err) {
    console.warn('[report_server] 启动真实后端桥接器失败:', err?.message || err);
  }
}

function stopAdvisorBridge() {
  if (advisorChild && !advisorChild.killed) {
    try { advisorChild.kill('SIGTERM'); } catch {}
    advisorChild = null;
  }
}

process.on('exit', stopAdvisorBridge);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { stopAdvisorBridge(); process.exit(0); });
}

async function fetchAdvisorHealth(force = false) {
  const now = Date.now();
  if (!force && advisorHealthCache.data && now - advisorHealthCache.at < 2500) {
    return advisorHealthCache.data;
  }
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch(`${ADVISOR_URL}/health`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const wrapped = {
      ready: Boolean(data.ok),
      version: data.version || null,
      edition: data.edition || null,
      mirrorReady: Boolean(data.mirrorReady),
      inventory: data.inventory || null,
      guidance: data.guidance || null,
      graph: data.graph || null,
      error: data.error || null
    };
    advisorHealthCache = { at: now, data: wrapped };
    return wrapped;
  } catch {
    const fallback = { ready: false, version: null, graph: null };
    advisorHealthCache = { at: now, data: fallback };
    return fallback;
  }
}

async function prepareViaRealBackend(payload) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${ADVISOR_URL}/prepare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
}

function sendJson(res, status, obj) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 2 * 1024 * 1024) {
        req.destroy();
        reject(new Error('请求体过大'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('无效的 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function sseFrame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function cleanOut(s) {
  return String(s || '').replace(/纺锤|spindle/gi, '知识星图');
}

function parseCategoryHeader(rawHeader, fallback) {
  const m = CATEGORY_HEADER_RE.exec(rawHeader);
  if (!m) return { match: null, route: { ...(fallback || { category: '与自己', subCategory: '与情绪', routeSource: 'default' }) } };
  const parts = m[1].split('|').map(s => s.trim());
  const cat = parts[0];
  const sub = parts[1] === '与邻人' ? '与邻居' : parts[1];
  const leaves = SUWEN_TAXONOMY[cat]?.[sub];
  if (leaves) {
    const route = { category: cat, subCategory: sub, routeSource: 'model' };
    if (parts[2] && leaves.includes(parts[2])) route.leaf = parts[2];
    return { match: m, route };
  }
  return { match: m, route: { ...(fallback || { category: '与自己', subCategory: '与情绪', routeSource: 'fallback' }) } };
}

function inferDomain(query, hits) {
  const q = String(query || '');
  if (/爸|妈|父|母|伴侣|老公|老婆|男友|女友|家人|亲戚|孩子|结婚|家庭/.test(q)) return '与亲族';
  if (/朋友|闺蜜|兄弟|室友|同事|帮忙|谢谢|客气|聚会|借钱/.test(q)) return '与友人';
  if (/老板|领导|合伙|合作|工作|职场|客户|团队|项目/.test(q)) return '与合作者';
  if (/社会|舆论|规则|网络|陌生人|公平|公共/.test(q)) return '与社会';
  if (/自然|猫|狗|植物|天气|山水/.test(q)) return '与自然';
  if (/自己|焦虑|内耗|情绪|自卑|习惯|健康|熬夜/.test(q)) return '与自己';
  const hitDom = hits.nodes.find(n => n.domain)?.domain;
  return hitDom || '与自己';
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function handleAskStream(req, res) {
  const body = await readJsonBody(req);
  const query = String(body.query || '').trim();
  if (!query) return sendJson(res, 400, { ok: false, error: '问题不能为空' });
  const chatMode = body.chat_mode !== false && body.mode !== 'deep';
  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  const sessionSummary = String(body.session_summary || '').trim();
  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : null;
  const llmCfg = normalizeLlmConfig(body.llmConfig, true);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  const clientCtrl = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) clientCtrl.abort();
  });

  try {
    const kb = await getKnowledgeIndex();

    // 默认路径：直接调用许知言官方服务器桌面接口（零密钥、无需小程序环境）
    if (llmCfg.provider === 'official') {
      let ticks = 0;
      res.write(sseFrame('thinking', { ticks }));
      const hb = setInterval(() => {
        if (!res.writableEnded && !clientCtrl.signal.aborted) {
          ticks++;
          res.write(sseFrame('thinking', { ticks }));
        }
      }, 1000);

      let official = null;
      try {
        official = await callOfficialTerminal({
          query,
          history,
          sessionSummary,
          signal: clientCtrl.signal
        });
      } finally {
        clearInterval(hb);
      }
      if (clientCtrl.signal.aborted || res.writableEnded) return;

      const replyText = cleanOut(official.reply || '');
      const route = {
        category: cleanOut(official.category || '与自己'),
        subCategory: cleanOut(official.subCategory || ''),
        routeSource: official.routeSource || 'official'
      };
      if (official.leaf) route.leaf = cleanOut(official.leaf);

      let highlightIds = Array.isArray(official.axiomTrace?.graphHighlightIds)
        ? official.axiomTrace.graphHighlightIds.filter(Boolean)
        : [];
      let axioms = Array.isArray(official.axiomTrace?.axioms) ? official.axiomTrace.axioms : [];
      if (!highlightIds.length) {
        const hits = kb.searchPublicKnowledge(`${query} ${replyText.slice(0, 120)}`, 5);
        const seedIds = hits.nodes.map(n => n.id).slice(0, 4);
        const traced = kb.traceCausalPaths(seedIds, 2, 32);
        highlightIds = traced.nodes.slice(0, 32).map(n => n.id);
        if (!axioms.length) {
          axioms = hits.nodes.slice(0, 5).map(n => ({ id: n.id, title: n.title }));
        }
      }

      const metaPayload = {
        floatingTags: Array.isArray(official.floatingTags) ? official.floatingTags.map(cleanOut) : [],
        retrievalSource: official.retrievalSource || 'xuzhiyan-official',
        knowledge: official.knowledge || {},
        axiomTrace: {
          coreIds: Array.isArray(official.axiomTrace?.coreIds) && official.axiomTrace.coreIds.length ? official.axiomTrace.coreIds : ['W'],
          axioms,
          branches: Array.isArray(official.axiomTrace?.branches) && official.axiomTrace.branches.length ? official.axiomTrace.branches : [route.category],
          graphHighlightIds: highlightIds
        },
        wasmUsed: Boolean(kb.stats?.wasmReady)
      };

      res.write(sseFrame('meta', metaPayload));
      res.write(sseFrame('route', route));
      res.write(sseFrame('tree_bloom', route));

      // 平滑分片输出，保持自然阅读节奏
      const chunkSize = 26;
      for (let i = 0; i < replyText.length && !clientCtrl.signal.aborted && !res.writableEnded; i += chunkSize) {
        res.write(sseFrame('delta', { text: replyText.slice(i, i + chunkSize) }));
        if (i + chunkSize < replyText.length) await sleep(10);
      }

      if (!res.writableEnded) {
        let savedSessionId = sessionId;
        try {
          const saved = createOrAppendSession({
            ownerId: DEFAULT_LOCAL_OWNER,
            sessionId: sessionId || undefined,
            userMessage: query,
            assistantMessage: replyText.trim(),
            category: route.category,
            subCategory: route.subCategory,
            sessionSummary: cleanOut(official.sessionSummary || sessionSummary)
          });
          savedSessionId = saved?.id || savedSessionId;
        } catch {}
        res.write(sseFrame('done', {
          reply: replyText.trim(),
          ...route,
          sessionId: savedSessionId,
          sessionSummary: cleanOut(official.sessionSummary || sessionSummary),
          retrievalSource: metaPayload.retrievalSource
        }));
        res.end();
      }
      return;
    }

    // 自定义 API 路径：复用本地知识星图与可选公开库，再按用户所选协议直连
    const prepared = await prepareViaRealBackend({
      query,
      chat_mode: chatMode,
      history,
      session_summary: sessionSummary
    });

    let messages = null;
    let routeFallback = null;
    let metaPayload = null;
    let outSummary = sessionSummary;
    let directText = '';

    if (prepared) {
      routeFallback = prepared.fallback || { category: '与自己', subCategory: '与情绪', routeSource: 'default' };
      outSummary = prepared.summary || sessionSummary;
      directText = prepared.direct || '';
      const trace = prepared.axiomTrace || { coreIds: ['W'], axioms: [], branches: [] };
      const highlightIds = Array.isArray(prepared.graphHighlightIds) ? prepared.graphHighlightIds : ['W'];
      metaPayload = {
        floatingTags: prepared.dual?.floatingTags || [],
        retrievalSource: prepared.dual?.retrievalSource || 'xzy-v323/caritas-public',
        knowledge: prepared.dual?.knowledge || {},
        axiomTrace: { ...trace, graphHighlightIds: highlightIds },
        wasmUsed: Boolean(kb.stats?.wasmReady)
      };
      messages = prepared.messages || [];
    } else {
      // 便携降级模式（未挂载外部公开知识库目录时仍可使用自带全图 + Blood WASM）
      const hits = kb.searchPublicKnowledge(query, chatMode ? 5 : 8);
      const seedIds = hits.nodes.map(n => n.id).slice(0, 4);
      const traced = kb.traceCausalPaths(seedIds, chatMode ? 2 : 3, 40);
      const category = inferDomain(query, hits);
      const tags = hits.claims.slice(0, 3).map(c => c.label).filter(Boolean);
      if (tags.length < 2) tags.push(category);
      routeFallback = { category, subCategory: tags[0] || '', routeSource: 'local-kb' };
      outSummary = `${category}：${query.slice(0, 40)}`;
      metaPayload = {
        floatingTags: tags,
        retrievalSource: 'local-public-kb',
        axiomTrace: {
          coreIds: ['W'],
          axioms: hits.nodes.slice(0, 5).map(n => ({ id: n.id, title: n.title })),
          branches: [category],
          graphHighlightIds: traced.nodes.slice(0, 32).map(n => n.id)
        },
        wasmUsed: traced.usedWasm
      };
      const evidenceBlock = [
        ...hits.claims.slice(0, 4).map(c => `- 命题「${c.label}」：${c.statement}`),
        ...hits.nodes.slice(0, 5).map(n => `- 节点[${n.id}] ${n.title}：${n.claim}`)
      ].join('\n');
      const sysPrompt = `你是许知言，一位温和、清醒、直接说人话的关系顾问。
核心判断习惯：把「对方相比原有约定实际多得到了什么」与「给予者是否暗中记成欠款/义务」分开看；区分客观事实、当时念头与行动，不给整个人或整段关系下定论。
风格：${chatMode ? '简聊模式——自然亲切，像朋友聊天一样先接住对方最在意的那句话，控制在 200-450 字内，结尾最多问一个真正会改变判断的问题。' : '深度模式——条理清晰，先给目前能成立的判断，再拆解关键事实、背后长期隐患与另一种可能，给出小步可行的边界与表达。'}
绝对禁止使用「作为 AI」「希望能帮到你」等套话，禁止出现任何历史旧模型代号。

【公开知识库参考依据（仅用于校准判断，不要机械背诵）】
${evidenceBlock || '- 起点 W：选择去爱（自由选择与边界）'}`;
      messages = [{ role: 'system', content: sysPrompt }];
      if (sessionSummary) messages.push({ role: 'system', content: `此前对话摘要：${sessionSummary}` });
      for (const h of history) {
        if ((h.role === 'user' || h.role === 'assistant') && h.content) {
          messages.push({ role: h.role, content: String(h.content) });
        }
      }
      messages.push({ role: 'user', content: query });
    }

    res.write(sseFrame('meta', metaPayload));
    res.write(sseFrame('route', routeFallback));
    res.write(sseFrame('thinking', { ticks: 0 }));

    // 原文直查命中：直接返回真实文章摘录，零额外模型消耗
    if (directText) {
      const safeDirect = cleanOut(directText);
      res.write(sseFrame('tree_bloom', routeFallback));
      res.write(sseFrame('delta', { text: safeDirect }));
      if (!res.writableEnded) {
        res.write(sseFrame('done', {
          reply: safeDirect,
          ...routeFallback,
          sessionSummary: outSummary,
          retrievalSource: metaPayload.retrievalSource
        }));
        res.end();
      }
      return;
    }

    if (!llmCfg.endpoint) {
      const fallbackEndpoint = resolveLlmEndpoint();
      if (fallbackEndpoint) llmCfg.endpoint = fallbackEndpoint;
    }
    if (!llmCfg.apiKey && !llmCfg.endpoint) {
      res.write(sseFrame('error', { error: '请先在右上角「接口设置」中填写自定义 API 地址，或切换回许知言官方服务' }));
      res.end();
      return;
    }

    let headerBuf = '';
    let reply = '';
    let bloomSent = false;
    let finalRoute = { ...routeFallback };

    const emitBody = text => {
      if (!text || res.writableEnded) return;
      const safe = cleanOut(text);
      reply += safe;
      res.write(sseFrame('delta', { text: safe }));
    };

    await streamCustomLlm(messages, llmCfg, {
      signal: clientCtrl.signal,
      defaultMaxTokens: chatMode ? 2048 : 8192,
      onDelta: piece => {
        if (!piece || res.writableEnded) return;
        if (!bloomSent) {
          headerBuf += piece;
          const parsed = parseCategoryHeader(headerBuf, routeFallback);
          if (parsed.match) {
            finalRoute = parsed.route;
            const rest = headerBuf.slice(parsed.match[0].length);
            bloomSent = true;
            res.write(sseFrame('tree_bloom', finalRoute));
            if (rest) emitBody(rest);
          } else {
            const trimmed = headerBuf.trimStart();
            const maybeHeader =
              trimmed.length < 96 &&
              !trimmed.includes('\n') &&
              (CATEGORY_PREFIX_RE.test(trimmed) || '首行照写'.startsWith(trimmed) || '首行只输出'.startsWith(trimmed));
            if (!maybeHeader) {
              bloomSent = true;
              res.write(sseFrame('tree_bloom', finalRoute));
              emitBody(headerBuf);
              headerBuf = '';
            }
          }
        } else {
          emitBody(piece);
        }
      }
    });

    if (!bloomSent && !res.writableEnded) {
      const parsed = parseCategoryHeader(headerBuf, routeFallback);
      finalRoute = parsed.route;
      const rest = parsed.match ? headerBuf.slice(parsed.match[0].length) : headerBuf;
      res.write(sseFrame('tree_bloom', finalRoute));
      if (rest) emitBody(rest);
    }

    if (!res.writableEnded) {
      let savedSessionId = sessionId;
      try {
        const saved = createOrAppendSession({
          ownerId: DEFAULT_LOCAL_OWNER,
          sessionId: sessionId || undefined,
          userMessage: query,
          assistantMessage: reply.trim(),
          category: finalRoute.category,
          subCategory: finalRoute.subCategory,
          sessionSummary: outSummary
        });
        savedSessionId = saved?.id || savedSessionId;
      } catch {}
      res.write(sseFrame('done', {
        reply: reply.trim(),
        ...finalRoute,
        sessionId: savedSessionId,
        sessionSummary: outSummary,
        retrievalSource: metaPayload.retrievalSource
      }));
      res.end();
    }
  } catch (err) {
    if (!clientCtrl.signal.aborted && !res.writableEnded) {
      res.write(sseFrame('error', { error: cleanOut(err?.message || String(err)) }));
      res.end();
    }
  }
}

const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = parsedUrl.pathname;

  try {
    if (await handleMcpHttp(req, res, parsedUrl, { readJsonBody, sendJson })) {
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      const [kb, advisorBackend] = await Promise.all([
        getKnowledgeIndex(),
        fetchAdvisorHealth(false)
      ]);
      return sendJson(res, 200, {
        ok: true,
        service: 'xuzhiyan-deep-analysis',
        stats: kb.stats,
        advisorBackend,
        defaultProvider: 'official',
        modelReady: true,
        customEnvReady: Boolean(resolveApiKey() && resolveLlmEndpoint()),
        chatReady: true,
        mcpReady: true,
        update: readUpdateStatus(WEB_ROOT)
      });
    }

    if (req.method === 'POST' && pathname === '/api/test-llm') {
      const body = await readJsonBody(req);
      const result = await testLlmConfig(body.llmConfig);
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (req.method === 'POST' && pathname === '/api/ask-stream') {
      return await handleAskStream(req, res);
    }

    if (req.method === 'POST' && pathname === '/api/trace') {
      const body = await readJsonBody(req);
      const kb = await getKnowledgeIndex();
      let seedIds = Array.isArray(body.seedIds) ? body.seedIds.filter(Boolean) : [];
      if (!seedIds.length && body.query) {
        const hits = kb.searchPublicKnowledge(String(body.query), 5);
        seedIds = hits.nodes.map(n => n.id);
      }
      const traced = kb.traceCausalPaths(seedIds, body.maxDepth || 3, body.maxVisited || 64);
      return sendJson(res, 200, traced);
    }

    if (req.method === 'GET' && pathname === '/api/reports') {
      return sendJson(res, 200, { ok: true, items: listJobs(DEFAULT_LOCAL_OWNER) });
    }

    if (req.method === 'POST' && pathname === '/api/reports') {
      const body = await readJsonBody(req);
      const job = createReportJob({
        context: body.context,
        focusQuestions: body.focusQuestions,
        depth: body.depth,
        llmConfig: body.llmConfig,
        ownerId: DEFAULT_LOCAL_OWNER
      });
      return sendJson(res, 202, {
        ok: true,
        jobId: job.id,
        status: job.status,
        depth: job.depth,
        webUrl: `http://${HOST}:${PORT}/?view=deep&report=${job.id}`
      });
    }

    const streamMatch = pathname.match(/^\/api\/reports\/([a-zA-Z0-9_-]+)\/stream$/);
    if (req.method === 'GET' && streamMatch) {
      const jobId = streamMatch[1];
      const job = loadJob(jobId);
      if (!job) return sendJson(res, 404, { ok: false, error: '未找到该报告任务' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(sseFrame('snapshot', {
        id: job.id,
        title: job.title,
        status: job.status,
        progress: job.progress,
        stages: job.stages,
        breaches: job.breaches,
        logs: job.logs?.slice(-20) || [],
        error: job.error || null
      }));
      if (job.status === 'completed' || job.status === 'failed') {
        res.write(sseFrame(job.status === 'completed' ? 'done' : 'error', {
          id: job.id,
          status: job.status,
          progress: job.progress,
          error: job.error || null
        }));
        res.end();
        return;
      }
      const unsub = subscribeJob(jobId, (event, data) => {
        if (res.writableEnded) return;
        res.write(sseFrame(event, data));
        if (event === 'done' || event === 'error') {
          unsub();
          res.end();
        }
      });
      const hb = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 15000);
      req.on('close', () => {
        clearInterval(hb);
        unsub();
      });
      return;
    }

    const jobMatch = pathname.match(/^\/api\/reports\/([a-zA-Z0-9_-]+)$/);
    if (req.method === 'GET' && jobMatch) {
      const job = loadJob(jobMatch[1]);
      if (!job) return sendJson(res, 404, { ok: false, error: '未找到该报告任务' });
      return sendJson(res, 200, { ok: true, report: job });
    }

    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    if (rel.includes('..') || /^(server|data|_build|blood-kernel)(\/|\\|$)/i.test(rel)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const full = path.join(WEB_ROOT, rel);
    if (!full.startsWith(WEB_ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(full).pipe(res);
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
});

server.listen(PORT, HOST, async () => {
  startAdvisorBridge();
  const scheduled = scheduleBackgroundAutoUpdate({ silent: false });
  const upd = readUpdateStatus(WEB_ROOT);
  const updNote = upd.disabled
    ? '自动更新已关闭'
    : (scheduled ? '后台已开始检查自动更新' : (upd.lastStatus === 'updated' ? `上次自动更新至 v${upd.localVersion}` : `当前版本 v${upd.localVersion}`));
  const kb = await getKnowledgeIndex().catch(e => {
    console.error('[report_server] KB warm-up warning:', e.message);
    return null;
  });
  console.log(`XUZHIYAN_SERVER_READY http://${HOST}:${PORT}/ | nodes=${kb?.stats?.nodeCount ?? '?'} edges=${kb?.stats?.edgeCount ?? '?'} wasm=${kb?.stats?.wasmReady ?? false} | ${updNote}`);
});
