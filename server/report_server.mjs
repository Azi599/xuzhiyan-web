import { auditFailure, problem } from './store_io.mjs';
// 许知言本地后台服务：静态托管 + 自动拉起真实许知言 v3.2.4 Python 内核 + 流式问答 + 深度脉络分析
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKnowledgeIndex } from './kb_index.mjs';
import {
  createReportJob, reportAvailability, reportSummary,
  listJobs,
  loadJob,
  subscribeJob,
  recoverInterruptedJobs,
  appendReportContext,
  cancelReportJob,
  deleteReportJob,
  loadJobVisualHtml,
  requireReportOwner
} from './analyzer.mjs';
import { scheduleBackgroundAutoUpdate, readUpdateStatus, recoverPendingInstall, sourceHash } from './auto_update.mjs';
import {
  normalizeLlmConfig, checkOfficialHealth,
  callOfficialTerminal,
  streamCustomLlm,
  testLlmConfig
} from './llm_client.mjs';
import { handleMcpHttp } from './mcp_http.mjs';
import { DEFAULT_LOCAL_OWNER, beginSessionTurn, authenticateBearer } from './auth_store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');
if (recoverPendingInstall(WEB_ROOT)) {
  throw new Error('已恢复上次安装，请重新启动');
}
const runningRelease=JSON.parse(fs.readFileSync(path.join(WEB_ROOT,'version.json'),'utf8'));
const assets=new Map(['index.html','styles.css','app.js','graph_engine.js','graph_data.js','graph_kernel_loader.js','graph_kernel.wasm','version.json'].map(name=>{
  const src=path.join(WEB_ROOT,name);
  if(fs.lstatSync(src).isSymbolicLink())throw new Error('无法读取站点资源');
  const bytes=fs.readFileSync(src);
  if(runningRelease.files?.[name] && runningRelease.files[name]!==sourceHash(name,bytes))throw new Error('站点文件与当前构建不一致');
  return [name,bytes];
}));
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

const USER_ENV_CACHE_TTL_MS = 60_000;
const userEnvCache = new Map(); // name -> { value, at }
const WARM_USER_ENV_NAMES = ['XZY_LLM_API_KEY', 'OPENAI_API_KEY', 'XZY_LLM_ENDPOINT', 'OPENAI_BASE_URL'];

function warmUserEnvCache() {
  if (process.platform !== 'win32') return;
  const missing = WARM_USER_ENV_NAMES.filter(n => !String(process.env[n] || '').trim());
  if (!missing.length) return;
  const now = Date.now();
  try {
    const namesLiteral = missing.map(n => `'${n}'`).join(',');
    const script = `$o=@{}; foreach($k in @(${namesLiteral})){ $o[$k]=[Environment]::GetEnvironmentVariable($k,'User') }; $o | ConvertTo-Json -Compress`;
    const out = execFileSync('pwsh', ['-NoProfile', '-Command', script], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2500,
      windowsHide: true
    }).trim();
    const parsed = out ? JSON.parse(out) : {};
    for (const name of missing) {
      userEnvCache.set(name, { value: String(parsed?.[name] || '').trim(), at: now });
    }
  } catch {
    for (const name of missing) {
      userEnvCache.set(name, { value: '', at: now });
    }
  }
}

function readEnvWithUserFallback(names) {
  for (const name of names) {
    const val = String(process.env[name] || '').trim();
    if (val) return val;
  }
  if (process.platform === 'win32') {
    const now = Date.now();
    for (const name of names) {
      const cached = userEnvCache.get(name);
      if (cached && now - cached.at < USER_ENV_CACHE_TTL_MS) {
        if (cached.value) return cached.value;
        continue;
      }
      let val = '';
      try {
        val = execFileSync('pwsh', [
          '-NoProfile', '-Command',
          `[Environment]::GetEnvironmentVariable("${name}","User")`
        ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000, windowsHide: true }).trim();
      } catch {}
      userEnvCache.set(name, { value: val, at: now });
      if (val) return val;
    }
  }
  return '';
}

function resolveApiKey() {
  return readEnvWithUserFallback(['XZY_LLM_API_KEY', 'OPENAI_API_KEY']);
}

function resolveLlmEndpoint() {
  const direct = readEnvWithUserFallback(['XZY_LLM_ENDPOINT']);
  if (direct) return direct;
  const base = readEnvWithUserFallback(['OPENAI_BASE_URL']).replace(/\/+$/, '');
  if (base) return base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  return readEnvWithUserFallback(['OPENAI_API_KEY']) ? 'https://api.openai.com/v1/chat/completions' : '';
}

function resolveLlmModel() {
  return readEnvWithUserFallback(['XZY_LLM_MODEL']) || 'gpt-4o-mini';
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

let shuttingDown = false;
function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  stopAdvisorBridge();
  const forceTimer = setTimeout(() => process.exit(0), 2000);
  forceTimer.unref?.();
  try {
    if (typeof server !== 'undefined' && server && server.listening) {
      server.closeAllConnections?.();
      server.close(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      });
      return;
    }
  } catch {}
  clearTimeout(forceTimer);
  process.exit(0);
}

process.on('exit', stopAdvisorBridge);
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, gracefulShutdown);
}

let officialProbe;
function officialStatus(){
  if (!officialProbe || Date.now()-officialProbe.at>10000) {
    officialProbe={at:Date.now(),value:checkOfficialHealth(1800)};
  }
  return officialProbe.value;
}

async function fetchAdvisorHealth(force = false) {
  if (process.env.XZY_DISABLE_ADVISOR === '1' && !process.env.XZY_ADVISOR_URL) {
    return { ready: false, version: null, graph: null };
  }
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
  if (process.env.XZY_DISABLE_ADVISOR === '1' && !process.env.XZY_ADVISOR_URL) {
    return null;
  }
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

function isStrictSameOriginLoopback(origin, hostHeader) {
  const rawOrigin = String(origin || '').trim();
  const rawHost = String(hostHeader || '').trim();
  if (!rawOrigin || !rawHost) return false;
  try {
    const u = new URL(rawOrigin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const hostname = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (hostname !== '127.0.0.1' && hostname !== 'localhost' && hostname !== '::1') return false;
    return u.host.toLowerCase() === rawHost.toLowerCase();
  } catch {
    return false;
  }
}

function setCors(req, res) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && isStrictSameOriginLoopback(origin, req?.headers?.host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization');
}

function sendJson(res, status, obj, req = null) {
  if (req) setCors(req, res);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', c => {
      if (settled) return;
      size += c.length;
      if (size > 2 * 1024 * 1024) {
        settled = true;
        const err = new Error('请求体过大');
        err.code = 'ERR_BODY_TOO_LARGE';
        err.httpStatus = 413;
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new SyntaxError('无效的 JSON 请求体');
        err.httpStatus = 400;
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sseFrame(event, data) {
  // Old readers stop only on done/error. The canonical file is never rewritten.
  if (process.env.XZY_COMPAT_102==='1' && (event==='cancelled'||event==='interrupted')) {
    data={...data,originalStatus:data?.status||event,status:'failed',error:data?.error||(event==='cancelled'?'任务已取消':'任务已中断')};
    event='error';
  }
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
  const ownerId = await resolveReportOwner(req);
  if (!ownerId) return sendJson(res, 401, { ok: false, error: '未授权访问' });
  const chatMode = body.chat_mode !== false && body.mode !== 'deep';
  let history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  let sessionSummary = String(body.session_summary || '').trim();
  const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : null;
  let llmCfg;
  try { llmCfg=normalizeLlmConfig(body.llmConfig,true); }
  catch { throw problem('请检查接口设置',400,-32602); }
  const turn=beginSessionTurn({
    ownerId,sessionId:sessionId||undefined,operationId:body.operationId||req.headers['idempotency-key'],
    intent:['web',query,chatMode,llmCfg.provider], expectedMessages:body.expectedMessages,query
  });
  if (turn.session) {
    history=turn.session.messages.slice(-12);
    sessionSummary=turn.session.sessionSummary||'';
  }
  const finish=(text,route,summary,source)=>{
    if (clientCtrl.signal.aborted || res.destroyed || res.writableEnded) return;
    const reply=String(text||'').trim();
    if (!reply) throw problem('未收到有效回答',502,-32010);
    const fields={category:route.category||'',subCategory:route.subCategory||'',sessionSummary:summary};
    const result={reply,...route,sessionSummary:summary,retrievalSource:source,
      saved:true,messageCount:(turn.session?.messages.length||0)+2};
    let payload;
    try { payload=turn.commit(reply,fields,result); }
    catch(err){
      auditFailure('chat.commit',err);
      res.write(sseFrame('error',{error:'本次回答未能保存，请保留文字后重试',saved:false}));
      res.end();
      return;
    }
    res.write(sseFrame('done',payload));
    res.end();
  };

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  const clientCtrl = new AbortController();
  const abortClient = () => {
    if (!res.writableEnded) clientCtrl.abort();
  };
  req.once('aborted', abortClient);
  res.once('close', abortClient);
  res.once('error', abortClient);

  try {
    if (turn.replay) {
      res.write(sseFrame('done',turn.replay));
      res.end();
      return;
    }
    const kb = await getKnowledgeIndex();

    // 默认路径：直接调用许知言官方服务器桌面接口（零密钥、无需小程序环境）
    if (llmCfg.provider === 'official') {
      let ticks = 0;
      if (!res.destroyed && !res.writableEnded) {
        try { res.write(sseFrame('thinking', { ticks })); } catch { clientCtrl.abort(); }
      }
      const hb = setInterval(() => {
        if (res.destroyed || res.writableEnded || clientCtrl.signal.aborted) {
          clearInterval(hb);
          return;
        }
        ticks++;
        try {
          res.write(sseFrame('thinking', { ticks }));
        } catch {
          clearInterval(hb);
          clientCtrl.abort();
        }
      }, 1000);
      hb.unref?.();

      let official = null;
      try {
        official = await callOfficialTerminal({
          query,
          history,
          sessionSummary,chatMode,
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

      finish(replyText,route,cleanOut(official.sessionSummary||sessionSummary),metaPayload.retrievalSource);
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
      finish(safeDirect,routeFallback,outSummary,metaPayload.retrievalSource);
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

    finish(reply,finalRoute,outSummary,metaPayload.retrievalSource);
  } catch (err) {
    if (!clientCtrl.signal.aborted && !res.writableEnded) {
      auditFailure('chat.incomplete',err);
      res.write(sseFrame('error',{error:err.httpStatus ? cleanOut(err.message) : '回答中断，请重试'}));
      res.end();
    }
  } finally {
    turn.close();
  }
}

function isLoopbackReq(req) {
  const addr = String(req?.socket?.remoteAddress || '');
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

async function resolveReportOwner(req) {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader) {
    try {
      const auth = await authenticateBearer(authHeader);
      return auth?.userId || null;
    } catch {
      return null;
    }
  }
  const origin = String(req.headers.origin || '').trim();
  if (origin && !isStrictSameOriginLoopback(origin, req.headers.host)) {
    return null;
  }
  return isLoopbackReq(req) ? DEFAULT_LOCAL_OWNER : null;
}

const DEFAULT_EXPORT_SAFETY_NOTICE = '重要提醒：如果关系中存在人身安全、威胁、控制、跟踪或暴力风险，请优先联系可信赖的人、当地紧急服务或专业机构，保留必要证据并确保自身安全。';
const EXPORT_SENSITIVE_KEYS = new Set([
  'ownerId', 'userId', 'apiKey', 'apikey', 'llmConfig', '_llmConfig',
  'secret', 'token', 'accessToken', 'refreshToken', 'authorization',
  'password', 'visualHtml', 'cookie', 'customHeaders', 'headers'
]);

function stripSensitiveDeep(value, depth = 0) {
  if (depth > 16 || value === null || value === undefined) return value;
  if (typeof value === 'string') return cleanOut(value);
  if (Array.isArray(value)) return value.map(item => stripSensitiveDeep(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (EXPORT_SENSITIVE_KEYS.has(k) || EXPORT_SENSITIVE_KEYS.has(k.toLowerCase())) continue;
      out[k] = stripSensitiveDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

function buildExportMarkdown(job) {
  const title = cleanOut(job.title || '关系脉络分析');
  const rawMd = typeof job.markdownReport === 'string' ? job.markdownReport.trim() : '';
  let body = rawMd ? cleanOut(rawMd) : '';
  if (!body) {
    const lines = [`# ${title}`, ''];
    if (job.directVerdict) {
      lines.push(`> **直答**：${cleanOut(job.directVerdict)}`, '');
    }
    if (job.summary) {
      lines.push('## 摘要', cleanOut(job.summary), '');
    }
    if (Array.isArray(job.facts) && job.facts.length) {
      lines.push('## 已陈述的客观事实', ...job.facts.map(f => `- ${cleanOut(f)}`), '');
    }
    if (Array.isArray(job.unknowns) && job.unknowns.length) {
      lines.push('## 待确认的未知项', ...job.unknowns.map(u => `- ${cleanOut(u)}`), '');
    }
    if (lines.length <= 2) {
      lines.push(`当前状态：${cleanOut(job.status || 'queued')}（报告正文尚未生成）。`);
    }
    body = lines.join('\n');
  }

  const riskLevel = String(job.riskLevel || '').trim().toLowerCase();
  const rawNotice = typeof job.safetyNotice === 'string' ? job.safetyNotice.trim() : '';
  const needBanner = riskLevel === 'high' || riskLevel === 'attention' || Boolean(rawNotice);
  if (needBanner) {
    const notice = cleanOut(rawNotice || DEFAULT_EXPORT_SAFETY_NOTICE);
    const label = riskLevel === 'high' ? '安全优先提醒' : '边界留意提醒';
    if (!body.trimStart().startsWith('> **'+label+'**')) {
      const quoted = notice.split(/\r?\n/).map(line => `> ${line}`).join('\n');
      body = `> **${label}**\n>\n${quoted}\n\n---\n\n${body}`;
    }
  }
  if(job.warnings?.length)body+='\n\n## 资料说明\n'+job.warnings.map(w=>'- '+cleanOut(w)).join('\n');
  return body.trim()+'\n';
}

function buildExportJson(job) {
  const base = job.aiHandoffJson && typeof job.aiHandoffJson === 'object' && !Array.isArray(job.aiHandoffJson)
    ? stripSensitiveDeep(job.aiHandoffJson)
    : {};
  const payload = {
    protocol: base.protocol || 'xuzhiyan-relation-report/v2',
    quality:job.quality, warnings:job.warnings, revision:job.revision,
    jobId: job.id,
    title: cleanOut(job.title || base.title || '关系脉络分析'),
    status: job.status || 'queued',
    depth: job.depth || base.depth || 'deep',
    analysisMode: job.analysisMode || base.analysisMode || 'relationship',
    riskLevel: job.riskLevel || base.riskLevel || 'none',
    safetyNotice: cleanOut(job.safetyNotice || base.safetyNotice || (job.riskLevel === 'high' ? DEFAULT_EXPORT_SAFETY_NOTICE : '')),
    summary: cleanOut(job.summary || base.summary || ''),
    directVerdict: cleanOut(job.directVerdict || base.directVerdict || ''),
    facts: stripSensitiveDeep(Array.isArray(job.facts) ? job.facts : (base.facts || [])),
    agreements: stripSensitiveDeep(Array.isArray(job.agreements) ? job.agreements : (base.agreements || [])),
    unknowns: stripSensitiveDeep(Array.isArray(job.unknowns) ? job.unknowns : (base.unknowns || [])),
    timeline: stripSensitiveDeep(Array.isArray(job.timeline) ? job.timeline : (base.timeline || [])),
    quoteCards: stripSensitiveDeep(Array.isArray(job.quoteCards) ? job.quoteCards : (base.quoteCards || [])),
    coreBreach: stripSensitiveDeep(job.coreBreach ?? base.coreBreach ?? null),
    breaches: stripSensitiveDeep(Array.isArray(job.breaches) ? job.breaches : (base.breaches || [])),
    ledger: stripSensitiveDeep(job.ledger ?? base.ledger ?? null),
    cycle: stripSensitiveDeep(Array.isArray(job.cycle) ? job.cycle : (base.cycle || [])),
    mirrors: stripSensitiveDeep(Array.isArray(job.mirrors) ? job.mirrors : (base.mirrors || [])),
    paths: stripSensitiveDeep(job.paths ?? base.paths ?? null),
    scripts: stripSensitiveDeep(Array.isArray(job.scripts) ? job.scripts : (base.scripts || [])),
    anchors: stripSensitiveDeep(Array.isArray(job.anchors) ? job.anchors : (base.anchors || [])),
    closing: cleanOut(job.closing || base.closing || ''),
    criticNotes: stripSensitiveDeep(Array.isArray(job.criticNotes) ? job.criticNotes : (base.criticNotes || [])),
    sharedRoots: stripSensitiveDeep(Array.isArray(job.sharedRoots) ? job.sharedRoots : (base.sharedRoots || [])),
    timelineChain: stripSensitiveDeep(Array.isArray(job.timelineChain) ? job.timelineChain : (base.timelineChain || [])),
    actionBoundaries: stripSensitiveDeep(Array.isArray(job.actionBoundaries) ? job.actionBoundaries : (base.actionBoundaries || [])),
    createdAt: job.createdAt || null,
    updatedAt: job.updatedAt || null
  };
  return payload;
}

const SAFE_JOB_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

async function authorizeReport(req, res, jobId) {
  const ownerId = await resolveReportOwner(req);
  if (!ownerId) {
    sendJson(res, 401, { ok: false, error: '未授权访问该报告' });
    return null;
  }
  const cleanId = String(jobId || '').trim();
  if (!SAFE_JOB_ID_RE.test(cleanId)) {
    sendJson(res, 400, { ok: false, error: '无效的报告编号' });
    return null;
  }
  const job = loadJob(cleanId);
  if (!job) {
    sendJson(res, 404, { ok: false, error: '未找到该报告任务' });
    return null;
  }
  try {
    return requireReportOwner(job, ownerId);
  } catch (err) {
    sendJson(res, err?.httpStatus || 403, { ok: false, error: err?.message || '无权访问该报告任务' });
    return null;
  }
}

const server = http.createServer(async (req, res) => {
  setCors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', 'http://localhost');
  } catch {
    return sendJson(res, 400, { ok: false, error: '无效的请求地址' });
  }
  const pathname = parsedUrl.pathname;

  try {
    if (await handleMcpHttp(req, res, parsedUrl, { readJsonBody, sendJson })) {
      return;
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      const [kb, advisorBackend, official] = await Promise.all([
        getKnowledgeIndex(), fetchAdvisorHealth(false), officialStatus()
      ]);
      return sendJson(res, 200, {
        ok: true,
        service: 'xuzhiyan-deep-analysis', version:runningRelease.version,
        stats: kb.stats,
        advisorBackend,
        defaultProvider: 'official',
        modelReady: official.ok, officialReady: official.ok,terminalModes:official.modes||[],
        customEnvReady: Boolean(resolveApiKey() && resolveLlmEndpoint()),
        chatReady: official.ok,
        mcpReady: true,
        update: {...readUpdateStatus(WEB_ROOT),runningVersion:runningRelease.version}
      });
    }

    if (req.method === 'POST' && pathname === '/api/test-llm') {
      const ownerId = await resolveReportOwner(req);
      if (!ownerId) return sendJson(res, 401, { ok: false, error: '未授权访问' });
      const body = await readJsonBody(req);
      const result = await testLlmConfig(body.llmConfig);
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (req.method === 'POST' && pathname === '/api/ask-stream') {
      return await handleAskStream(req, res);
    }

    if (req.method === 'POST' && pathname === '/api/trace') {
      const ownerId = await resolveReportOwner(req);
      if (!ownerId) return sendJson(res, 401, { ok: false, error: '未授权访问' });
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
      const ownerId = await resolveReportOwner(req);
      if (!ownerId) return sendJson(res, 401, { ok: false, error: '未授权访问' });
      return sendJson(res, 200, { ok: true, items: listJobs(ownerId) });
    }

    if (req.method === 'POST' && pathname === '/api/reports') {
      const ownerId = await resolveReportOwner(req);
      if (!ownerId) return sendJson(res, 401, { ok: false, error: '未授权访问' });
      const body = await readJsonBody(req);
      const job = createReportJob({
        context: body.context,
        focusQuestions: body.focusQuestions,
        depth: body.depth,
        analysisMode: body.analysisMode,
        llmConfig: body.llmConfig,
        operationId:body.operationId||req.headers['idempotency-key'],ownerId
      });
      return sendJson(res, 202, {
        ok: true,
        jobId: job.id, revision:job.revision,
        status: job.status,
        depth: job.depth,
        analysisMode: job.analysisMode,
        riskLevel: job.riskLevel || 'none',
        webUrl: `http://${HOST}:${PORT}/?view=deep&report=${job.id}`,
        visualUrl: `http://${HOST}:${PORT}/api/reports/${job.id}/visual`
      });
    }

    const visualMatch = pathname.match(/^\/api\/reports\/([^/]+)\/visual$/);
    if (req.method === 'GET' && visualMatch) {
      let jobId;
      try { jobId = decodeURIComponent(visualMatch[1]); } catch { return sendJson(res, 400, { ok: false, error: '无效的报告编号' }); }
      const job = await authorizeReport(req, res, jobId);
      if (!job) return;
      const html = loadJobVisualHtml(job.id);
      if (!html) return sendJson(res, 404, { ok: false, error: '可视化报告尚未生成' });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      });
      res.end(html);
      return;
    }

    const exportMatch = pathname.match(/^\/api\/reports\/([^/]+)\/export$/);
    if (req.method === 'GET' && exportMatch) {
      let jobId;
      try { jobId = decodeURIComponent(exportMatch[1]); } catch { return sendJson(res, 400, { ok: false, error: '无效的报告编号' }); }
      const job = await authorizeReport(req, res, jobId);
      if (!job) return;
      const fmt = String(parsedUrl.searchParams.get('format') || 'md').trim().toLowerCase();
      if (fmt !== 'md' && fmt !== 'json') {
        return sendJson(res, 400, { ok: false, error: '不支持的导出格式，仅支持 md 或 json' });
      }
      const available=reportAvailability(job);
      if (!available[fmt==='md'?'markdown':'json']) return sendJson(res,409,{ok:false,error:'报告尚未完成或缺少此格式'});
      const safeId = job.id.replace(/[^A-Za-z0-9_-]/g, '');
      setCors(req, res);
      if (fmt === 'md') {
        const md = buildExportMarkdown(job);
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="xuzhiyan-report-${safeId}.md"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(md);
        return;
      }
      const exported = buildExportJson(job);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="xuzhiyan-report-${safeId}.json"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(`${JSON.stringify(exported, null, 2)}\n`);
      return;
    }

    const appendMatch = pathname.match(/^\/api\/reports\/([a-zA-Z0-9_-]+)\/append$/);
    if (req.method === 'POST' && appendMatch) {
      const jobId = appendMatch[1];
      const job = await authorizeReport(req, res, jobId);
      if (!job) return;
      const body = await readJsonBody(req);
      const updated = appendReportContext(
        jobId,
        job.ownerId || DEFAULT_LOCAL_OWNER,
        body.extraContext,
        body.focusQuestions,
        body.llmConfig, {operationId:body.operationId||req.headers['idempotency-key'],expectedRevision:body.expectedRevision}
      );
      return sendJson(res, 202, { ok: true, jobId: updated.id, status: updated.status, revision:updated.revision });
    }

    const cancelMatch = pathname.match(/^\/api\/reports\/([a-zA-Z0-9_-]+)\/cancel$/);
    if (req.method === 'POST' && cancelMatch) {
      const jobId = cancelMatch[1];
      const job = await authorizeReport(req, res, jobId);
      if (!job) return;
      const body=await readJsonBody(req);
      const updated=cancelReportJob(jobId,job.ownerId,{operationId:body.operationId||req.headers['idempotency-key'],expectedRevision:body.expectedRevision});
      return sendJson(res, 200, { ok: true, jobId: updated.id, status: updated.status, revision:updated.revision });
    }

    const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
    const streamMatch = pathname.match(/^\/api\/reports\/([a-zA-Z0-9_-]+)\/stream$/);
    if (req.method === 'GET' && streamMatch) {
      const jobId = streamMatch[1];
      const job = await authorizeReport(req, res, jobId);
      if (!job) return;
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
        breaches: job.breaches, revision:job.revision, quality:job.quality, warnings:job.warnings,
        logs: job.logs?.slice(-20) || [],
        error: job.error || null
      }));
      if (TERMINAL_STATUSES.has(job.status)) {
        res.write(sseFrame(job.status === 'completed' ? 'done' : job.status === 'failed' ? 'error' : job.status, {
          ...reportSummary(job),
          error: job.error || null
        }));
        res.end();
        return;
      }
      let cleaned = false;
      let hb = null;
      let unsub = () => {};
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (hb) {
          clearInterval(hb);
          hb = null;
        }
        try { unsub(); } catch {}
        req.off('close', cleanup);
        req.off('aborted', cleanup);
        res.off('close', cleanup);
        res.off('error', cleanup);
      };
      function abortProgress(err) {
        cleanup();
        auditFailure('report.stream',err);
        if (res.destroyed || res.writableEnded) return;
        try { res.end(sseFrame('error',{id:jobId,error:'无法继续获取进度，请刷新'})); }
        catch { res.destroy(); }
      }
      let lastStamp = job.updatedAt;
      hb = setInterval(() => {
        if (res.destroyed || res.writableEnded) {
          cleanup();
          return;
        }
        try {
          const latest=loadJob(jobId);
          if (!latest || latest.ownerId!==job.ownerId) {
            res.write(sseFrame('cancelled',{id:jobId,status:'deleted'}));cleanup();res.end();return;
          }
          if (TERMINAL_STATUSES.has(latest.status)) {
            const event=latest.status==='completed'?'done':latest.status==='failed'?'error':latest.status;
            res.write(sseFrame(event,reportSummary(latest)));cleanup();res.end();return;
          }
          if (lastStamp!==latest.updatedAt) {
            lastStamp=latest.updatedAt;
            res.write(sseFrame('snapshot',{...reportSummary(latest),stages:latest.stages}));
          } else res.write(': ping\n\n');
        } catch (err) { abortProgress(err); }
      }, 5000);
      hb.unref?.();
      unsub = subscribeJob(jobId, (event, data) => {
        if (res.destroyed || res.writableEnded) {
          cleanup();
          return;
        }
        try {
          res.write(sseFrame(event, data));
        } catch (err) {
          abortProgress(err);
          return;
        }
        if (event === 'done' || event === 'error' || event === 'cancelled' || event === 'interrupted') {
          cleanup();
          res.end();
        }
      });
      req.once('close', cleanup);
      req.once('aborted', cleanup);
      res.once('close', cleanup);
      res.once('error', cleanup);
      return;
    }

    const jobMatch = pathname.match(/^\/api\/reports\/([^/]+)$/);
    if (req.method === 'GET' && jobMatch) {
      let jobId;
      try { jobId = decodeURIComponent(jobMatch[1]); } catch { return sendJson(res, 400, { ok: false, error: '无效的报告编号' }); }
      const job = await authorizeReport(req, res, jobId);
      if (!job) return;
      return sendJson(res, 200, { ok: true, report: {...job,available:reportAvailability(job)} });
    }
    if (req.method === 'DELETE' && jobMatch) {
      let jobId;
      try { jobId = decodeURIComponent(jobMatch[1]); } catch { return sendJson(res, 400, { ok: false, error: '无效的报告编号' }); }
      const owner=await resolveReportOwner(req);
      if(!owner) return sendJson(res,401,{ok:false,error:'未授权访问'});
      const rev=parsedUrl.searchParams.get('revision');
      const out=deleteReportJob(jobId,owner,{expectedRevision:rev===null?undefined:Number(rev)});
      return sendJson(res, 200, out);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      res.writeHead(400, { 'X-Content-Type-Options': 'nosniff' });
      res.end('Bad Request');
      return;
    }
    if (decoded.includes('\0')) {
      res.writeHead(400, { 'X-Content-Type-Options': 'nosniff' });
      res.end('Bad Request');
      return;
    }
    const full = path.resolve(WEB_ROOT, decoded === '/' ? 'index.html' : '.' + decoded);
    const relNorm = path.relative(WEB_ROOT, full).replace(/\\/g, '/');
    if (
      !relNorm ||
      relNorm.startsWith('..') ||
      path.isAbsolute(relNorm) ||
      relNorm.split('/').some(seg => seg.startsWith('.')) ||
      /^(server|data|_build|blood-kernel)(\/|$)/i.test(relNorm)
    ) {
      res.writeHead(403, { 'X-Content-Type-Options': 'nosniff' });
      res.end('Forbidden');
      return;
    }
    if (assets.has(relNorm)) {
      const content=assets.get(relNorm);
      res.writeHead(200,{'Content-Type':MIME[path.extname(relNorm)] || 'application/octet-stream',
        'Content-Length':content.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      return res.end(req.method==='HEAD'?undefined:content);
    }
    if (!fs.existsSync(full)) {
      res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
      res.end('Not found');
      return;
    }
    const lst = fs.lstatSync(full);
    if (lst.isSymbolicLink() || lst.isDirectory() || !lst.isFile()) {
      res.writeHead(403, { 'X-Content-Type-Options': 'nosniff' });
      res.end('Forbidden');
      return;
    }
    const realRoot = fs.realpathSync.native(WEB_ROOT);
    const realFull = fs.realpathSync.native(full);
    const realRel = path.relative(realRoot, realFull).replace(/\\/g, '/');
    if (
      !realRel ||
      realRel.startsWith('..') ||
      path.isAbsolute(realRel) ||
      realRel.split('/').some(seg => seg.startsWith('.')) ||
      /^(server|data|_build|blood-kernel)(\/|$)/i.test(realRel)
    ) {
      res.writeHead(403, { 'X-Content-Type-Options': 'nosniff' });
      res.end('Forbidden');
      return;
    }
    const ext = path.extname(realFull).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const rs = fs.createReadStream(realFull);
    rs.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'X-Content-Type-Options': 'nosniff' });
        res.end('Internal Error');
      } else if (!res.destroyed) {
        res.destroy();
      }
    });
    rs.pipe(res);
  } catch (err) {
    if (res.headersSent || res.writableEnded || res.destroyed) {
      try { if (!res.writableEnded) res.end(); } catch {}
      return;
    }
    const rawCode = err?.httpStatus ?? err?.statusCode;
    const code = Number.isInteger(rawCode) && rawCode >= 400 && rawCode < 600
      ? rawCode
      : 500;
    if (code >= 500) {
      console.error('[report_server]', req.method, pathname, err?.name || 'Error');
      return sendJson(res,code,{ok:false,error:err?.code===-32010?err.message:'服务暂不可用，请稍后重试'});
    }
    return sendJson(res, code, { ok: false, error: err?.message || '请求无效' });
  }
});

server.on('error', err => {
  console.error('[report_server] server error:', err?.code || err?.message || err);
  stopAdvisorBridge();
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  warmUserEnvCache();
  try {
    recoverInterruptedJobs();
  } catch (err) {
    console.error('[report_server] recovery warning:', err?.message || err);
  }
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
