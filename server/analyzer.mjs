// 许知言后台长任务：6 阶段深度关系破口分析与公理溯源引擎
// 仅从环境变量读取大模型接口与密钥，绝不明文落盘或打印。
import fs from 'node:fs';
import { withStoreLock, processAlive, fingerprint, problem, atomicFile, operationKey, checkOperation, auditFailure } from './store_io.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKnowledgeIndex } from './kb_index.mjs';
import { normalizeLlmConfig, callOfficialTerminal, callCustomLlm } from './llm_client.mjs';
import { renderVisualReportHtml } from './visual_report_renderer.mjs';
import { evaluateEthicalSignals } from './cognition_engine.mjs';

export const ANALYSIS_MODES = Object.freeze(['relationship', 'conflict', 'decision', 'change']);
const ANALYSIS_MODE_SET = new Set(ANALYSIS_MODES);
const ANALYSIS_MODE_GUIDANCE = Object.freeze({
  relationship: '【场景侧重·关系脉络】全面梳理互动结构、期待与界限错位、隐性账本及长期模式，严格区分事实、推断与未知项。',
  conflict: '【场景侧重·冲突复盘】重点还原本次冲突的触发点、原话语境、情绪与防御升级路径及潜在成因，避免把责任简单归给某一方。',
  decision: '【场景侧重·重大决策】并列拆解主要选项、现实约束、可逆成本、观察窗口与核心红线，不替当事人下绝对的离合命令。',
  change: '【场景侧重·长期变化】对比不同时间节点的稳定度、边界落实与重复模式，明确哪些已改善、哪些仍在循环、哪些仍待确认。'
});

export function normalizeAnalysisMode(mode) {
  const s = String(mode || '').trim().toLowerCase();
  return ANALYSIS_MODE_SET.has(s) ? s : 'relationship';
}

function getAnalysisModeGuidance(job) {
  return ANALYSIS_MODE_GUIDANCE[normalizeAnalysisMode(job?.analysisMode)];
}

function applyEthicalEscalation(job) {
  if (!job || typeof job !== 'object') return;
  let signals;
  try {
    signals = evaluateEthicalSignals(String(job.context || ''));
  } catch {
    return;
  }
  if (!signals || (signals.riskLevel !== 'high' && signals.riskLevel !== 'attention')) {
    return;
  }
  const rank = { '': 0, unknown: 0, none: 0, low: 1, medium: 2, attention: 2, high: 3 };
  const currentRank = rank[String(job.riskLevel || '').toLowerCase()] || 0;
  const nextRank = rank[signals.riskLevel] || 0;
  if (nextRank >= currentRank) {
    job.riskLevel = signals.riskLevel;
  }
  if (signals.safetyNotice) {
    const notice = sanitizeOut(signals.safetyNotice).trim();
    const cur = String(job.safetyNotice || '').trim();
    if (signals.riskLevel === 'high') {
      if (!cur) {
        job.safetyNotice = notice;
      } else if (!cur.includes(notice)) {
        job.safetyNotice = cur === DEFAULT_SAFETY_NOTICE ? notice : `${notice}\n${cur}`;
      }
    } else if (!cur) {
      job.safetyNotice = notice;
    }
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');

const ADVISOR_URL = (process.env.XZY_ADVISOR_URL || `http://127.0.0.1:${process.env.XZY_ADVISOR_PORT || 18791}`).replace(/\/+$/, '');
const OFFICIAL_THROTTLE_MS = 900;
const recentRequests = [];
let pendingOfficial = 0;
async function acquireOfficial(signal) {
  for (;;) {
    throwIfSignalAborted(signal);
    const now=Date.now();
    while (recentRequests.length && now-recentRequests[0]>=60000) recentRequests.shift();
    if (pendingOfficial < 2 && recentRequests.length < 12) {
      pendingOfficial++;
      recentRequests.push(now);
      return;
    }
    const wait=recentRequests.length>=12 ? Math.max(1,recentRequests[0]+60010-now) : 200;
    await sleep(wait,signal);
  }
}
const DEFAULT_SAFETY_NOTICE = '重要提醒：如果关系中存在人身安全、威胁、控制、跟踪或暴力风险，请优先联系可信赖的人、当地紧急服务或专业机构，保留必要证据并确保自身安全。本报告仅作关系脉络参考，不替代专业心理、法律或安全援助。';
const BANNED_WORD_SOURCE = '\\u7eba\\u9524|\\u0073pindle';
const BANNED_WORD_RE = new RegExp(BANNED_WORD_SOURCE, 'gi');
const BANNED_WORD_TEST_RE = new RegExp(BANNED_WORD_SOURCE, 'i');
const DOMAINS = ['与自己', '与亲族', '与友人', '与合作者', '与社会', '与自然', '与其它'];

const USER_ENV_CACHE_TTL_MS = 60_000;
const userEnvCache = new Map(); // name -> { value, at }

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

async function searchRealGraph(query, topK = 6, signal = null) {
  let timeout = null;
  const ctrl = new AbortController();
  const onAbort = () => {
    try { ctrl.abort(); } catch {}
  };
  if (signal?.aborted) return null;
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  timeout = setTimeout(() => {
    try { ctrl.abort(); } catch {}
  }, 12000);
  try {
    const res = await fetch(`${ADVISOR_URL}/search-graph`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, topK }),
      signal: ctrl.signal
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

const listeners = new Map(); // jobId -> Set<fn>
const runningJobs = new Set();
const sharedKey=Symbol.for('xzy.activeReportAttempts');
const localAttempts=globalThis[sharedKey]??=new Set();
const scheduled = new Map(); // Per-process secrets never enter the report file.
const jobAbortControllers = new Map();

const REPORT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function redactSecret(text) {
  return String(text || '')
    .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi, '$1***:***@')
    .replace(/((?:api[_-]?key|x-api-key|x-goog-api-key|authorization|token|cookie|password)\s*[:=]\s*)(?:bearer\s+)?[^\s,;'"}\]]+/gi, '$1***')
    .replace(/\b(?:oc_sk_|sk-)[A-Za-z0-9_-]{8,}/g, '***')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, '***');
}

function isRegularJsonFile(dir, name) {
  if (!name.endsWith('.json')) return false;
  const id = name.slice(0, -5);
  if (!REPORT_ID_RE.test(id)) return false;
  try {
    const st = fs.lstatSync(path.join(dir, name));
    return st.isFile() && !st.isSymbolicLink();
  } catch {
    return false;
  }
}

function getDataRoot() {
  return process.env.XZY_DATA_ROOT ? path.resolve(process.env.XZY_DATA_ROOT) : path.join(WEB_ROOT, 'data');
}

function getReportsDir() {
  return path.join(getDataRoot(), 'reports');
}

function safeReportId(id) {
  const raw = String(id || '').trim();
  if (!REPORT_ID_RE.test(raw)) {
    const err = new Error('无效的报告编号');
    err.httpStatus = 400;
    err.code = -32602;
    throw err;
  }
  return raw;
}

function resolveContainedReportPath(id, ext, create = true) {
  const safe = safeReportId(id);
  const dir = path.resolve(getReportsDir());
  if (create) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const fp = path.resolve(dir, `${safe}${ext}`);
  const rel = path.relative(dir, fp);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error('非法报告路径');
    err.httpStatus = 400;
    throw err;
  }
  return fp;
}

function reportFile(id, create = true) {
  return resolveContainedReportPath(id, '.json', create);
}

function visualReportFile(id, create = true) {
  return resolveContainedReportPath(id, '.html', create);
}

function emitJob(jobId, event, data) {
  const set = listeners.get(jobId);
  if (!set) return;
  for (const fn of set) {
    try { fn(event, data); } catch {}
  }
}

export function subscribeJob(jobId, fn) {
  if (!listeners.has(jobId)) listeners.set(jobId, new Set());
  listeners.get(jobId).add(fn);
  return () => {
    const set = listeners.get(jobId);
    if (!set) return;
    set.delete(fn);
    if (!set.size) listeners.delete(jobId);
  };
}

export function requireReportOwner(job, ownerId) {
  const expected = String(ownerId || '').trim();
  const actual = String(job?.ownerId || '').trim();
  if (!job || !expected || actual !== expected) {
    const err = new Error('无权访问该分析报告');
    err.code = -32003;
    err.httpStatus = 403;
    throw err;
  }
  return job;
}

function createNotFoundError() {
  const err = new Error('分析任务不存在');
  err.code = -32004;
  err.httpStatus = 404;
  return err;
}

function ensureJobShape(job) {
  if (!job || typeof job !== 'object') return job;
  const arrayFields = [
    'focusQuestions', 'revisions', 'facts', 'agreements', 'unknowns', 'timeline', 'quoteCards',
    'breaches', 'sharedRoots', 'timelineChain', 'actionBoundaries', 'cycle', 'mirrors',
    'scripts', 'anchors', 'criticNotes', 'warnings', 'logs'
  ];
  for (const key of arrayFields) {
    if (!Array.isArray(job[key])) job[key] = [];
  }
  if (typeof job.progress !== 'number' || !Number.isFinite(job.progress)) job.progress = 0;
  if (!job.paths || typeof job.paths !== 'object') job.paths = { stay: null, leave: null };
  if (!job.graphTrace || typeof job.graphTrace !== 'object') {
    job.graphTrace = { seedNodes: [], highlightNodeIds: [], edgePairs: [], domains: [] };
  }
  if (!job.graphTrace.seedNodes) job.graphTrace.seedNodes = [];
  if (!job.graphTrace.highlightNodeIds) job.graphTrace.highlightNodeIds = [];
  if (!job.graphTrace.edgePairs) job.graphTrace.edgePairs = [];
  if (!job.graphTrace.domains) job.graphTrace.domains = [];
  if (!('coreBreach' in job)) job.coreBreach = null;
  if (!('ledger' in job)) job.ledger = null;
  if (!('storyDeck' in job)) job.storyDeck = null;
  if (!('aiHandoffJson' in job)) job.aiHandoffJson = null;
  if (typeof job.markdownReport !== 'string') job.markdownReport = '';
  if (typeof job.summary !== 'string') job.summary = '';
  if (typeof job.directVerdict !== 'string') job.directVerdict = '';
  if (typeof job.closing !== 'string') job.closing = '';
  if (typeof job.safetyNotice !== 'string') job.safetyNotice = '';
  if (typeof job.riskLevel !== 'string') job.riskLevel = '';
  job.analysisMode = normalizeAnalysisMode(job.analysisMode);
  if (typeof job.hasVisualHtml !== 'boolean') job.hasVisualHtml = false;
  if (!('visualHtml' in job)) job.visualHtml = null;
  if (typeof job.error !== 'string' && job.error != null) job.error = String(job.error);
  return job;
}

const ACTIVE = new Set(['queued', 'running']);
const TERMINAL = new Set(['cancelled', 'interrupted', 'failed', 'completed']);
const writeTransaction = fn => withStoreLock(getDataRoot(), 'reports', fn);
const markerPath = id => path.join(getDataRoot(), '.deleted', safeReportId(id) + '.json');
const versionOf = job => Math.max(Number.isSafeInteger(job.revision) ? job.revision : 0,(job.revisions || []).length);

function hasMarker(id) {
  try { fs.lstatSync(markerPath(id)); return true; }
  catch (err) { if (err.code === 'ENOENT') return false; throw err; }
}

function hideInternal(job) {
  for (const key of ['execution','operations','createFingerprint','visualDigest','ownerKey']) {
    if (Object.hasOwn(job, key)) Object.defineProperty(job, key, { enumerable: false });
  }
  return job;
}

function filterHighRisk(job) {
  if (job.riskLevel !== 'high') return;
  job.scripts = [];
  for (const p of Object.values(job.paths || {})) if (p) p.scripts = [];
  // Only rebuild pre-policy artifacts in memory. A legacy download cannot escape
  // the same projection through a stale markdown string or cached HTML.
  if (job.status === 'completed' && !job.safeProjection) {
    job.safetyNotice ||= DEFAULT_SAFETY_NOTICE;
    job.markdownReport = buildMarkdownReport(job);
    job.storyDeck = buildStoryDeck(job);
    job.aiHandoffJson = buildAiHandoff(job, job.storyDeck);
    job.hasVisualHtml = false;
    job.visualHtml = null;
    delete job.visualDigest;
    delete job.result;
    delete job.report;
  }
}

function readRecord(id) {
  const file = reportFile(id, false);
  if (hasMarker(id)) return null;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink()) throw new Error('Invalid report file');
    const job = JSON.parse(fs.readFileSync(file,'utf8'));
    if (!job?.ownerId) { auditFailure('report.unassigned',{code:'EOWNER'});return null; }
    if (!job || job.id !== id || !REPORT_ID_RE.test(String(job.ownerId || '')) ||
        !(ACTIVE.has(job.status) || TERMINAL.has(job.status))) throw new Error('Invalid report metadata');
    if (job.progress != null && (!Number.isFinite(job.progress) || job.progress < 0 || job.progress > 100)) {
      throw new Error('Invalid progress');
    }
    if (job.status === 'completed' && ((job.stages || []).some(s=>s?.status==='running') ||
        (job.progress != null && job.progress !== 100))) throw new Error('Invalid completion');
    if (!job.markdownReport && typeof job.reportMarkdown === 'string') job.markdownReport=job.reportMarkdown;
    if (!job.aiHandoffJson && job.reportJson) job.aiHandoffJson=job.reportJson;
    if (job.status==='completed' && job.progress == null) job.progress=100;
    const legacyCache=job.status==='completed' && job.hasVisualHtml===undefined &&
      !versionOf(job) && !job.safeProjection;
    ensureJobShape(job);
    job.revision = versionOf(job);
    job.quality ||= job.status === 'completed' ? 'legacy' : 'pending';
    job.hasVisualHtml = !!(job.status === 'completed' && (job.hasVisualHtml || legacyCache) && fs.existsSync(visualReportFile(id, false)));
    delete job.reportMarkdown;
    delete job.reportJson;
    // Pre-fix jobs could have completed solely from placeholders.
    if(job.quality==='legacy' && job.warnings.some(w=>/回退结构|调用失败|阶段返回内容无法解析/.test(w))){
      job.quality='unverified';job.hasVisualHtml=false;
    }
    filterHighRisk(job);
    return hasMarker(id) ? null : job;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    auditFailure('report.read',err);
    throw problem('报告暂时无法读取，请稍后重试',503,-32010);
  }
}

function persist(job) {
  job.updatedAt = new Date().toISOString();
  job.revision = versionOf(job);
  const record = {...job, visualHtml:null};
  // The preceding release reads these names. Always derive both in one write.
  delete record.reportMarkdown;
  delete record.reportJson;
  if (job.status==='completed') {
    record.reportMarkdown=job.markdownReport;
    record.reportJson=job.aiHandoffJson;
  }
  for (const key of ['llmConfig','apiKey','_llmConfig','secret']) delete record[key];
  atomicFile(reportFile(job.id), JSON.stringify(record));
}

function currentAttempt(job) {
  const present = readRecord(job.id);
  return !!present && ACTIVE.has(present.status) && !!job.execution?.id &&
    present.execution?.id === job.execution.id && present.revision === job.revision;
}

function saveJob(job) {
  return writeTransaction(() => {
    if (!currentAttempt(job)) throw createAbortError('已有更新的操作');
    if (job.status === 'completed') {
      if (!job.markdownReport?.trim() || !job.aiHandoffJson || !job.storyDeck ||
          job.progress !== 100 || job.stages.some(s => s.status !== 'done')) throw new Error('报告内容不完整');
      // JSON is the commit point. HTML is an optional cache, never a source of truth.
      if (job.visualHtml) {
        try {
          atomicFile(visualReportFile(job.id), job.visualHtml);
          job.visualDigest = fingerprint(job.visualHtml);
          job.hasVisualHtml = true;
        } catch (err) {
          auditFailure('report.visual',err);
          job.hasVisualHtml = false;
          job.warnings.push('网页文件保存失败，可从报告重新生成');
          job.quality='limited';
        }
      }
    }
    if(job.aiHandoffJson) {
      job.aiHandoffJson.visualHtmlAvailable=Boolean(job.hasVisualHtml||job.storyDeck);
      job.aiHandoffJson.quality=job.quality;
      job.aiHandoffJson.warnings=job.warnings;
      job.aiHandoffJson.revision=job.revision;
    }
    persist(TERMINAL.has(job.status) ? {...job,execution:null} : job);
  });
}
function isOrphan(job) {
  if (!job || !ACTIVE.has(job.status)) return false;
  if (!job.execution) return !(Date.now()-Date.parse(job.updatedAt||job.createdAt)<3600000);
  if (job.execution.pid===process.pid) return !localAttempts.has(job.execution.id);
  return !processAlive(job.execution.pid);
}

function interruptOrphan(job) {
  if (!isOrphan(job)) return job;
  job.status='interrupted';
  job.interruptedAt=new Date().toISOString();
  job.interruptionReason=job.error='上次分析未完成，已保留提交的内容';
  job.quality='unavailable';
  job.execution=null;
  const step=job.stages?.find(s=>s.status==='running')||job.stages?.find(s=>s.status==='pending');
  if(step){step.status='interrupted';step.note=job.error;}
  persist(job);
  return job;
}

export function loadJob(jobId) {
  if (typeof jobId !== 'string' || !REPORT_ID_RE.test(jobId)) return null;
  let job = readRecord(jobId);
  if (isOrphan(job)) job=writeTransaction(()=>interruptOrphan(readRecord(jobId)));
  return job ? hideInternal(job) : null;
}
export function reportAvailability(job) {
  const ready = job?.status === 'completed';
  return {
    markdown: ready && !!job.markdownReport?.trim(),
    json: ready && !!job.aiHandoffJson && typeof job.aiHandoffJson === 'object',
    story: ready && !!job.storyDeck,
    visual: ready && !!(job.storyDeck || job.hasVisualHtml || job.visualHtml?.trim())
  };
}
export function reportSummary(job) {
  const available = reportAvailability(job);
  return {
    id:job.id,ownerId:job.ownerId,title:job.title || '关系脉络分析',
    status:job.status,depth:job.depth,analysisMode:job.analysisMode,
    revision:versionOf(job),progress:job.progress||0,breachCount:job.breaches.length,
    summary:job.summary||'',riskLevel:job.riskLevel || 'unknown',safetyNotice:job.safetyNotice||'',
    quality:job.quality, warnings:job.warnings, available,
    hasVisualHtml:available.visual,createdAt:job.createdAt,updatedAt:job.updatedAt,error:job.error||null
  };
}

export function listJobs(ownerId = null) {
  const dir = getReportsDir();
  if (!fs.existsSync(dir)) return [];
  const result = [];
  let unreadable=0;
  for (const name of fs.readdirSync(dir)) {
    if (!isRegularJsonFile(dir, name)) continue;
    try {
      const job = loadJob(name.slice(0,-5));
      if (job && (!ownerId || job.ownerId === ownerId)) result.push(reportSummary(job));
    } catch { unreadable++; }
  }
  if (unreadable) auditFailure('report.unreadable', {code:'EINVALID'});
  result.sort((a,b)=>String(b.updatedAt||b.createdAt).localeCompare(String(a.updatedAt||a.createdAt))||a.id.localeCompare(b.id));
  return result;
}

export function loadJobVisualHtml(id) {
  const job = loadJob(id);
  if (!job || job.status !== 'completed') return null;
  const fp = visualReportFile(id, false);
  if (job.hasVisualHtml && (job.visualDigest || (!job.revision && job.riskLevel !== 'high'))) {
    try {
      const st=fs.lstatSync(fp);
      if (st.isFile() && !st.isSymbolicLink()) {
        const html=fs.readFileSync(fp,'utf8');
        if (html.trim() && (!job.visualDigest || fingerprint(html)===job.visualDigest)) return html;
      }
    } catch(err) { if (err.code !== 'ENOENT') auditFailure('report.cache',err); }
  }
  if (job.visualHtml?.trim()) return job.visualHtml;
  if (!job.storyDeck) return null;
  try {
    return renderVisualReportHtml(job.storyDeck,job.markdownReport||'',{
      brand:'许知言',title:job.title||job.storyDeck.title||'关系脉络分析',
      storageKey:'xzy:read:'+job.id+':'+job.revision,
      aiHandoffPrompt:job.storyDeck.aiHandoffPrompt||''
    });
  } catch(err) { auditFailure('report.render',err); return null; }
}


function sanitizeOut(s) {
  return String(s || '').replace(BANNED_WORD_RE, '知识星图');
}

function sanitizeDeep(value, depth = 0) {
  if (depth > 20) return value;
  if (typeof value === 'string') return sanitizeOut(value);
  if (Array.isArray(value)) return value.map(v => sanitizeDeep(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'visualHtml' || k === 'apiKey' || k === 'llmConfig') continue;
      out[k] = sanitizeDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

function containsBannedWord(value, seen = new Set(), depth = 0) {
  if (depth > 12) return false;
  if (typeof value === 'string') return BANNED_WORD_TEST_RE.test(value);
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some(v => containsBannedWord(v, seen, depth + 1));
  for (const [k, v] of Object.entries(value)) {
    if (k === 'context' || k === 'revisions' || k === 'logs' || k === 'visualHtml') continue;
    if (containsBannedWord(v, seen, depth + 1)) return true;
  }
  return false;
}

function hasBannedWordInAnalysis(job) {
  const snapshot = {
    title: job.title,
    summary: job.summary,
    facts: job.facts,
    agreements: job.agreements,
    unknowns: job.unknowns,
    timeline: job.timeline,
    quoteCards: job.quoteCards,
    coreBreach: job.coreBreach,
    breaches: job.breaches,
    ledger: job.ledger,
    cycle: job.cycle,
    mirrors: job.mirrors,
    directVerdict: job.directVerdict,
    paths: job.paths,
    scripts: job.scripts,
    anchors: job.anchors,
    closing: job.closing,
    criticNotes: job.criticNotes,
    safetyNotice: job.safetyNotice,
    sharedRoots: job.sharedRoots,
    timelineChain: job.timelineChain,
    actionBoundaries: job.actionBoundaries,
    markdownReport: job.markdownReport,
    storyDeck: job.storyDeck,
    aiHandoffJson: job.aiHandoffJson
  };
  return containsBannedWord(snapshot);
}

function sanitizeAnalysisFields(job) {
  const fields = [
    'title', 'summary', 'facts', 'agreements', 'unknowns', 'timeline', 'quoteCards',
    'coreBreach', 'breaches', 'ledger', 'cycle', 'mirrors', 'directVerdict', 'paths',
    'scripts', 'anchors', 'closing', 'criticNotes', 'safetyNotice', 'sharedRoots',
    'timelineChain', 'actionBoundaries', 'graphTrace', 'markdownReport', 'storyDeck',
    'aiHandoffJson'
  ];
  for (const key of fields) {
    if (job[key] !== undefined && job[key] !== null) {
      job[key] = sanitizeDeep(job[key]);
    }
  }
}

function asText(value, fallback = '', _depth = 0) {
  if (value == null) return fallback;
  if (_depth > 6) return fallback;
  if (typeof value === 'string') {
    const s = sanitizeOut(value.trim());
    return s || fallback;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return sanitizeOut(String(value));
  if (Array.isArray(value)) {
    const parts = value.map(v => asText(v, '', _depth + 1)).filter(Boolean);
    return parts.length ? sanitizeOut(parts.join('；')) : fallback;
  }
  if (typeof value === 'object') {
    const keys = [
      'text', 'title', 'message', 'statement', 'name', 'label', 'summary', 'value',
      'detail', 'description', 'claim', 'quote', 'line', 'action', 'event', 'reflection',
      'question', 'side', 'scene', 'purpose', 'need', 'boundary', 'rootAxiom', 'surface',
      'midLayerPattern', 'herNeed', 'hisBoundary', 'keyQuestion', 'verdict'
    ];
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(value, k) && value[k] != null && value[k] !== '') {
        const s = asText(value[k], '', _depth + 1);
        if (s) return s;
      }
    }
    const vals = Object.values(value)
      .map(v => (typeof v === 'string' || typeof v === 'number' ? sanitizeOut(String(v)) : ''))
      .filter(Boolean);
    if (vals.length) return sanitizeOut(vals.join(' '));
  }
  return fallback;
}

function asStringList(value, limit = 20) {
  if (value == null) return [];
  let list = [];
  if (Array.isArray(value)) list = value;
  else if (typeof value === 'string') list = [value];
  else if (typeof value === 'object') {
    if (Array.isArray(value.items)) list = value.items;
    else if (Array.isArray(value.list)) list = value.list;
    else if (Array.isArray(value.values)) list = value.values;
    else {
      const t = asText(value, '');
      list = t ? [t] : [];
    }
  }
  const out = [];
  for (const item of list) {
    const t = asText(item, '');
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

function uniqueStrings(list, limit = 50) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const t = asText(item, '');
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

function normalizeQuestionList(value, limit = 30) {
  return asStringList(value, limit).map(s => s.slice(0, 500));
}

function clampScore(value, fallback = 50) {
  let n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n > 0 && n <= 1) n = n * 100;
  return Math.round(Math.max(0, Math.min(100, n)));
}

function normalizeDomain(value) {
  const s = asText(value, '');
  if (!s) return '与自己';
  if (DOMAINS.includes(s)) return s;
  for (const d of DOMAINS) {
    const bare = d.replace(/^与/, '');
    if (bare && s.includes(bare)) return d;
  }
  if (s.includes('亲') || s.includes('家')) return '与亲族';
  if (s.includes('友')) return '与友人';
  if (s.includes('合作') || s.includes('同事') || s.includes('伙伴')) return '与合作者';
  if (s.includes('社会')) return '与社会';
  if (s.includes('自然')) return '与自然';
  return '与其它';
}

function extractJson(text) {
  if (text && typeof text === 'object') return text;
  const s = String(text || '').trim();
  if (!s) return null;
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [];
  if (fenced) candidates.push(fenced[1].trim());
  candidates.push(s);
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch {}
    const firstObj = candidate.indexOf('{');
    const lastObj = candidate.lastIndexOf('}');
    if (firstObj >= 0 && lastObj > firstObj) {
      try { return JSON.parse(candidate.slice(firstObj, lastObj + 1)); } catch {}
    }
    const firstArr = candidate.indexOf('[');
    const lastArr = candidate.lastIndexOf(']');
    if (firstArr >= 0 && lastArr > firstArr) {
      try { return JSON.parse(candidate.slice(firstArr, lastArr + 1)); } catch {}
    }
  }
  return null;
}

function createAbortError(message = '任务已取消') {
  const err = new Error(message);
  err.name = 'AbortError';
  err.code = -32005;
  return err;
}

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR' || err.code === -32005));
}

function throwIfSignalAborted(signal, message) {
  if (signal?.aborted) throw createAbortError(signal.reason?.message || message || '任务已取消');
}

function sleep(ms, signal = null) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(createAbortError(signal.reason?.message));
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(t);
      reject(createAbortError(signal.reason?.message));
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function getJobSignal(jobId) {
  return jobAbortControllers.get(jobId)?.signal || null;
}

function throwIfJobAborted(jobId) {
  const signal = getJobSignal(jobId);
  if (signal?.aborted) throw createAbortError(signal.reason?.message || '任务已取消');
}

function isJobAborted(jobId) {
  const signal = getJobSignal(jobId);
  return Boolean(signal?.aborted);
}

function pushWarning(job, message) {
  if (!job || !job.id) return;
  const text = sanitizeOut(redactSecret(message));
  if (!text) return;
  if (!Array.isArray(job.warnings)) job.warnings = [];
  if (!job.warnings.includes(text)) job.warnings.push(text);
  if (job.warnings.length > 40) job.warnings = job.warnings.slice(-40);
  if (!Array.isArray(job.logs)) job.logs = [];
  job.logs.push({ time: new Date().toISOString(), stage: 'warning', text });
  if (job.logs.length > 120) job.logs = job.logs.slice(-120);
  emitJob(job.id, 'warning', { id: job.id, warning: text });
}

async function callAstra(systemPrompt, userPrompt, opts = {}) {
  const cfg = opts.llmConfig || normalizeLlmConfig(null, true);
  const signal = opts.signal || null;
  throwIfSignalAborted(signal);

  if (cfg.provider === 'custom') {
    const useCfg = { ...cfg };
    // 仅在沿用服务端默认 endpoint 时才允许补全环境变量密钥，防止将服务端密钥发往用户指定的任意地址
    if (!useCfg.endpoint) {
      useCfg.endpoint = resolveLlmEndpoint();
      if (!useCfg.apiKey) useCfg.apiKey = resolveApiKey();
    }
    if (!useCfg.reasoningEffort && opts.effort) useCfg.reasoningEffort = opts.effort;
    if (!useCfg.model) useCfg.model = resolveLlmModel();
    throwIfSignalAborted(signal);
    const out = await callCustomLlm(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      useCfg,
      { timeoutMs: opts.timeoutMs || 180000, defaultMaxTokens: opts.maxTokens || 4096, signal }
    );
    throwIfSignalAborted(signal);
    if (typeof out === 'string') return out;
    if (out && typeof out === 'object') {
      const c = out.reply ?? out.text ?? out.content ?? out.message ?? '';
      if (Array.isArray(c)) return c.map(x => (typeof x === 'string' ? x : x?.text || x?.content || '')).join('');
      return String(c || '');
    }
    return String(out ?? '');
  }

  if (opts.skipThrottle !== true) {
    await sleep(OFFICIAL_THROTTLE_MS, signal);
  }
  throwIfSignalAborted(signal);
  await acquireOfficial(signal);
  let res;
  try {
    res = await callOfficialTerminal({
    query: `${systemPrompt}\n\n${userPrompt}`,
    history: [],
    sessionSummary: '',
    timeoutMs: opts.timeoutMs || 105000,
    signal
    });
  } finally { pendingOfficial--; }
  throwIfSignalAborted(signal);
  const reply = res && typeof res === 'object'
    ? String(res.reply ?? res.text ?? res.content ?? '').trim()
    : String(res ?? '').trim();
  if (!reply) throw new Error('许知言官方服务未返回有效内容');
  return reply;
}

function validStage(key, data) {
  if (!data || typeof data !== 'object') return false;
  const hasText = v => typeof v==='string' && !!v.trim();
  const any = (...values) => values.some(hasText);
  switch (key) {
    case 'breakdown': {
      const list=Array.isArray(data)?data:data.breaches;
      return Array.isArray(list) && list.length>0 && list.every(b=>b && any(b.title,b.name,b.surface,b.symptom,b.description));
    }
    case 'trace':return any(data.surface,data.midLayerPattern,data.rootAxiom,data.root_axiom,data.keyQuestion,data.pattern,data.deeperQuery,data.herNeed,data.hisBoundary);
    case 'model':return any(data.summary,data.overview);
    case 'strategy':return any(data.directVerdict,data.directAnswer,data.verdict);
    case 'critic':return [data.criticNotes,data.notes,data.unknowns,data.speculationFlags].some(v=>Array.isArray(v)&&v.some(hasText))
      || ['none','low','medium','attention','high'].includes(data.riskLevel) || hasText(data.safetyNotice);
    default:return false;
  }
}

async function safeCallJson(job,{system,prompt,effort='low',maxTokens=2000,llmConfig}) {
  const current=job.stages.find(s=>s.status==='running');
  const label=current?.label||'分析';
  try {
    throwIfJobAborted(job.id);
    if (!currentAttempt(job)) throw createAbortError('报告已更新');
    const raw=await callAstra(system,prompt,{effort,maxTokens,llmConfig,signal:getJobSignal(job.id)});
    throwIfJobAborted(job.id);
    const parsed=extractJson(raw);
    if (!validStage(current?.key,parsed)) throw problem('这一步没有返回有效内容',502,-32010);
    return parsed;
  } catch(err) {
    if (isAbortError(err) || isJobAborted(job.id)) throw err;
    const msg=err?.httpStatus===429?'当前请求较多，请稍后重试':
      err?.httpStatus===413?'分析材料超过单次处理长度，请精简后重试':label+'未完成，请稍后重试';
    pushWarning(job,msg);
    throw Object.assign(new Error(msg),{publicMessage:msg,code:err?.code});
  }
}


function makeInitialStages() {
  return [
    { key: 'breakdown', label: '事实与破口拆解', status: 'pending', note: '等待开始' },
    { key: 'trace', label: '公理库两轮溯源', status: 'pending', note: '等待开始' },
    { key: 'model', label: '账本·闭环·镜子建模', status: 'pending', note: '等待开始' },
    { key: 'strategy', label: '策略路径与话术生成', status: 'pending', note: '等待开始' },
    { key: 'critic', label: '独立自审质检', status: 'pending', note: '等待开始' },
    { key: 'deliver', label: '报告与视觉交付', status: 'pending', note: '等待开始' }
  ];
}

function ensureStages(job) {
  const required = ['breakdown', 'trace', 'model', 'strategy', 'critic', 'deliver'];
  if (!Array.isArray(job.stages) || !required.every(k => job.stages.some(s => s?.key === k))) {
    job.stages = makeInitialStages();
  }
}

function updateStage(job, key, status, note, progress) {
  throwIfJobAborted(job.id);
  if (!Array.isArray(job.stages)) job.stages = makeInitialStages();
  let st = job.stages.find(s => s.key === key);
  if (!st) {
    st = { key, label: key, status: 'pending', note: '' };
    job.stages.push(st);
  }
  st.status = status;
  if (note) st.note = sanitizeOut(note);
  if (typeof progress === 'number') {
    job.progress = Math.max(0, Math.min(100, Math.round(progress)));
  }
  if (!Array.isArray(job.logs)) job.logs = [];
  if (note) {
    job.logs.push({ time: new Date().toISOString(), stage: key, text: sanitizeOut(note) });
    if (job.logs.length > 120) job.logs = job.logs.slice(-120);
  }
  saveJob(job);
  emitJob(job.id, 'progress', {
    id: job.id,
    status: job.status,
    progress: job.progress,
    stages: job.stages,
    log: note ? sanitizeOut(note) : '',
    breachCount: Array.isArray(job.breaches) ? job.breaches.length : 0
  });
}

function splitContextSentences(context, limit = 11) {
  return String(context || '')
    .split(/[\n\r。！？!?；;]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 4)
    .slice(0, limit);
}

function normalizeTimeline(rawTimeline, job, facts = []) {
  const raw = Array.isArray(rawTimeline)
    ? rawTimeline
    : Array.isArray(rawTimeline?.nodes)
      ? rawTimeline.nodes
      : Array.isArray(rawTimeline?.timeline)
        ? rawTimeline.timeline
        : [];

  const nodes = [];
  for (let i = 0; i < Math.min(11,raw.length); i++) {
    const item = raw[i];
    let node = null;
    if (typeof item === 'string') {
      node = { time: '', timeTag: '', event: sanitizeOut(item), safetyScore: undefined, evidence: '' };
    } else if (item && typeof item === 'object') {
      node = {
        time: asText(item.time ?? item.date ?? item.when ?? item.stage ?? '', ''),
        timeTag: asText(item.timeTag ?? item.tag ?? item.phase ?? '', ''),
        event: asText(item.event ?? item.title ?? item.description ?? item.text ?? item.node ?? item.fact ?? '', ''),
        safetyScore: item.safetyScore ?? item.score ?? item.safety ?? undefined,
        evidence: asText(item.evidence ?? item.quote ?? item.detail ?? '', '')
      };
    }
    if (!node?.event) continue;
    node.timeTag ||= '';
    node.time ||= node.timeTag ? '' : '时间待确认';
    node.index=nodes.length+1;
    node.safetyScore=node.safetyScore==null?null:clampScore(node.safetyScore,null);
    nodes.push(node);
  }

  let prev = null;
  for (const node of nodes) {
    if (prev === null || node.safetyScore == null) {
      node.safetyDelta = 0;
      node.safetyTrend = 'baseline';
    } else {
      const delta = node.safetyScore - prev;
      node.safetyDelta = delta;
      node.safetyTrend = delta > 2 ? 'up' : delta < -2 ? 'down' : 'flat';
    }
    prev = node.safetyScore;
  }
  return nodes;
}

function normalizeQuoteCards(raw, job) {
  const arr = Array.isArray(raw) ? raw : [];
  const cards = [];
  for (let i = 0; i < arr.length && cards.length < 8; i++) {
    const item = arr[i];
    if (typeof item === 'string') {
      const q = sanitizeOut(item.trim());
      if (q) {
        cards.push({
          id: `Q${cards.length + 1}`,
          speaker: '材料原话',
          quote: q,
          context: '',
          signal: '',
          timeTag: '',
          safetyScore: null
        });
      }
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const quote = asText(item.quote ?? item.text ?? item.content ?? item.line ?? item.sentence ?? '', '');
    if (!quote) continue;
    cards.push({
      id: asText(item.id, `Q${cards.length + 1}`) || `Q${cards.length + 1}`,
      speaker: asText(item.speaker ?? item.role ?? item.who ?? '材料原话', '材料原话'),
      quote,
      context: asText(item.context ?? item.scene ?? item.background ?? '', ''),
      signal: asText(item.signal ?? item.insight ?? item.note ?? item.meaning ?? '', ''),
      timeTag: asText(item.timeTag ?? item.tag ?? '', ''),
      safetyScore: item.safetyScore == null ? null : clampScore(item.safetyScore, 50)
    });
  }

  if (!cards.length) {
    const ctx = String(job?.context || '');
    const quoteRe = /["“”'‘’「」『』]([^"“”'‘’「」『』]{4,160})["“”'‘’「」『』]/g;
    let m;
    while ((m = quoteRe.exec(ctx)) && cards.length < 6) {
      const q = sanitizeOut(m[1].trim());
      if (q) {
        cards.push({
          id: `Q${cards.length + 1}`,
          speaker: '材料原话',
          quote: q,
          context: '',
          signal: '',
          timeTag: '',
          safetyScore: null
        });
      }
    }
  }

  if (!cards.length) {
    const first = splitContextSentences(job?.context, 1)[0];
    if (first) {
      cards.push({
        id: 'Q1',
        speaker: '材料原文',
        quote: sanitizeOut(first.slice(0, 160)),
        context: '（来自原始上下文，待核对是否原话）',
        signal: '',
        timeTag: '',
        safetyScore: null
      });
    }
  }
  return cards;
}

function normalizeBreach(raw, index) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const title = asText(src.title ?? src.name ?? src.label, `破口 ${index + 1}`);
  const symptom = asText(src.symptom ?? src.surface ?? src.phenomenon ?? src.description, '');
  const followUpHint = asText(src.followUpHint ?? src.longTermPattern ?? src.hint ?? '', '');
  const searchQuery = asText(src.searchQuery ?? src.query ?? title, title);
  const rootAxiom = asText(src.rootAxiom ?? src.rootCause ?? '', '');
  const midLayerPattern = asText(src.midLayerPattern ?? src.longTermPattern ?? followUpHint, followUpHint);
  const keyQuestion = asText(src.keyQuestion ?? src.key_question ?? src.turningQuestion ?? '', '');
  return {
    id: asText(src.id, `B${index + 1}`) || `B${index + 1}`,
    title,
    domain: normalizeDomain(src.domain),
    symptom,
    searchQuery,
    followUpHint,
    surface: asText(src.surface ?? symptom, symptom),
    midLayerPattern,
    rootAxiom,
    crossLinks: asStringList(src.crossLinks ?? src.cross_links ?? [], 8),
    herNeed: asText(src.herNeed ?? src.her_need ?? '', ''),
    hisBoundary: asText(src.hisBoundary ?? src.his_boundary ?? '', ''),
    keyQuestion,
    seedNodes: [],
    axioms: [],
    tracedEdgePairs: [],
    usedWasm: false,
    vectorMode: 'lexical',
    matchedArticle: null,
    warnings: [],
    rootCause: rootAxiom,
    longTermPattern: midLayerPattern,
    turningQuestion: keyQuestion
  };
}

function buildBreakdownPrompt(job, isDeep) {
  const focus = Array.isArray(job.focusQuestions) && job.focusQuestions.length
    ? job.focusQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')
    : '请全面排查关系中积累的破口与隐患';
  const countHint = isDeep ? '请识别 4 到 6 个核心破口。' : '请聚焦识别 2 到 3 个最核心的破口。';
  return `${getAnalysisModeGuidance(job)}\n\n请把下面的关系上下文拆解为清晰的客观事实、至多 11 个有材料支持的时间轴节点，缺失时返回空数组、关键原话切片、核心破口。注意：一个明显的破口往往不是一时的偶然，而是长期积累隐患的显露。禁止脑补未发生的剧情，统一使用「许知言」或「知识星图」。\n\n【上下文】\n${job.context}\n\n【重点问题】\n${focus}\n\n请严格返回如下合法 JSON 对象：\n{\n  "title": "简短标题(<=18字)",\n  "summary": "一句话概括(<=120字)",\n  "facts": ["已陈述的客观事实"],\n  "agreements": ["原有约定或隐含期待"],\n  "unknowns": ["材料中未明确、需要确认的未知项"],\n  "timeline": [\n    {"time": "可确认的时间或阶段", "timeTag": "早期|积累期|转折期|当下|待确认", "event": "该节点发生的事实", "safetyScore": 0, "evidence": "对应事实或原话"}\n  ],\n  "quoteCards": [\n    {"speaker": "谁说的", "quote": "关键原话切片", "context": "语境", "signal": "这句话透露的信号", "timeTag": "早期|积累期|转折期|当下"}\n  ],\n  "coreBreach": {"id": "B1", "title": "核心破口", "summary": "一句话说明"},\n  "breaches": [\n    {\n      "id": "B1",\n      "title": "破口名称(<=16字)",\n      "domain": "与自己|与亲族|与友人|与合作者|与社会|与自然|与其它",\n      "symptom": "表面看到的现象",\n      "searchQuery": "用于检索公理库的短主题词(<=20字)",\n      "followUpHint": "长期可能积累的隐患方向"\n    }\n  ]\n}\n要求：timeline 必须恰好 11 个节点；safetyScore 为 0-100，用于表示该节点相对的安全/稳定感受趋势；如材料不足，请把无法确认的内容放进 unknowns，不要编造。${countHint}`;
}

function applyBreakdown(job, raw, isDeep) {
  const s = Array.isArray(raw)
    ? { breaches: raw }
    : (raw && typeof raw === 'object' ? raw : {});

  const facts = asStringList(s.facts ?? s.objectiveFacts ?? [], 16);
  const agreements = asStringList(s.agreements ?? s.promises ?? [], 12);
  const unknowns = asStringList(s.unknowns ?? s.unknown ?? s.pendingQuestions ?? [], 12);

  job.facts = facts;
  job.agreements = agreements;
  job.unknowns = unknowns.length ? unknowns : ['材料中未明确说明的时间点、承诺细节与双方真实意图仍需确认'];
  const fallbackTitle = sanitizeOut(String(job.context || '').slice(0, 18).replace(/\s+/g, ' ')) + '…';
  job.title = asText(s.title, '') || fallbackTitle || '关系脉络分析';

  let rawBreaches = Array.isArray(s.breaches) ? s.breaches : [];
  if (!rawBreaches.length) throw new Error('没有可用的分析内容');
  rawBreaches = rawBreaches.slice(0, isDeep ? 6 : 3);
  job.breaches = rawBreaches.map((b, i) => normalizeBreach(b, i));

  const core = s.coreBreach && typeof s.coreBreach === 'object' ? s.coreBreach : {};
  const first = job.breaches[0];
  job.coreBreach = {
    id: asText(core.id, first.id || 'B1') || (first.id || 'B1'),
    title: asText(core.title ?? core.name, first.title || '核心破口') || (first.title || '核心破口'),
    summary: asText(core.summary ?? core.detail ?? core.description, first.surface || first.symptom || '') || (first.surface || first.symptom || '')
  };

  job.timeline = normalizeTimeline(s.timeline ?? s.timelineNodes ?? s.nodes, job, job.facts);
  job.quoteCards = normalizeQuoteCards(s.quoteCards ?? s.quotes ?? s.quote_slices, job);
  job.summary = asText(s.summary, '') || job.summary || '';
}

function buildTraceRefsText(b, realGraph) {
  const axiomText = (b.axioms || [])
    .map((a, idx) => `${idx + 1}. [${a.id || '?'}] ${a.title || ''}：${a.statement || ''}`)
    .join('\n');
  const planBlock = Array.isArray(realGraph?.plan) && realGraph.plan.length
    ? `\n\n【真实后端图谱与 BGE 语义研读材料】\n${realGraph.plan.slice(0, 5).map(s => `- ${asText(s, '研读材料')}`).join('\n')}`
    : '';
  const meta = realGraph
    ? `\n\n【图谱元信息】vectorMode=${sanitizeOut(realGraph.vectorMode || 'lexical')}；matchedArticle=${sanitizeOut(realGraph.title || '无')}`
    : '';
  return `${axiomText}${planBlock}${meta}`.trim();
}

function buildTracePrompt(job, b, refsText, round, prevText = '') {
  const schema = `返回 JSON：\n{\n  "surface": "表面看到的现象(<=100字)",\n  "midLayerPattern": "中层长期互动模式(<=140字)",\n  "rootAxiom": "底层公理或核心判断偏差(<=120字)",\n  "crossLinks": ["与其它破口/领域/公理的交叉关联"],\n  "herNeed": "她/付出方真正需要被看见的核心需要(<=100字)",\n  "hisBoundary": "他/接收方需要守住的边界或应承担的责任(<=100字)",\n  "keyQuestion": "最需要确认的1个关键问题(<=60字)",\n  "deeperQuery": "如需再往公理底层深挖，应检索的短词(<=16字)",\n  "warnings": ["不确定或待确认项"]\n}`;
  if (round === 2) {
    return `继续对破口「${b.title}」做第二轮底层公理溯源。上一轮判断：${prevText}\n新增检索依据：\n${refsText || '无新增依据'}\n\n【客观上下文】\n${job.context}\n\n${schema}`;
  }
  return `围绕关系破口「${b.title}」（领域：${b.domain}，表面现象：${b.surface || b.symptom || '待确认'}），结合以下真实图谱、公理库与公开命题依据，剖析它背后的深层原因与长期隐患。严格依据事实，不要臆测；不确定的内容写进 warnings。\n\n【客观上下文】\n${job.context}\n\n【命中公开依据】\n${refsText || '基础起点 W（选择去爱）'}\n\n${schema}`;
}

function applyTraceResult(b, t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return;
  const surface = asText(t.surface ?? t.symptom ?? t.phenomenon ?? '', '');
  if (surface) b.surface = surface;
  const mid = asText(t.midLayerPattern ?? t.mid_layer_pattern ?? t.longTermPattern ?? t.pattern ?? '', '');
  if (mid) b.midLayerPattern = mid;
  const root = asText(t.rootAxiom ?? t.root_axiom ?? t.rootCause ?? t.coreAxiom ?? '', '');
  if (root) b.rootAxiom = root;
  const cross = asStringList(t.crossLinks ?? t.cross_links ?? t.links ?? [], 10);
  if (cross.length) b.crossLinks = cross;
  const her = asText(t.herNeed ?? t.her_need ?? t.giverNeed ?? '', '');
  if (her) b.herNeed = her;
  const his = asText(t.hisBoundary ?? t.his_boundary ?? t.receiverBoundary ?? '', '');
  if (his) b.hisBoundary = his;
  const key = asText(t.keyQuestion ?? t.key_question ?? t.turningQuestion ?? '', '');
  if (key) b.keyQuestion = key;
  const warns = asStringList(t.warnings ?? t.uncertainties ?? [], 8);
  b.warnings = Array.isArray(b.warnings) ? b.warnings : [];
  for (const w of warns) {
    if (w && !b.warnings.includes(w)) b.warnings.push(w);
  }
  b.rootCause = b.rootAxiom;
  b.longTermPattern = b.midLayerPattern;
  b.turningQuestion = b.keyQuestion;
}

function finalizeBreach(b) {
  if (!b.surface) b.surface = b.symptom || '表面现象尚待确认';
  if (!b.midLayerPattern) b.midLayerPattern = b.followUpHint || '长期互动模式尚待确认';
  if (!b.rootAxiom) {
    b.rootAxiom = b.axioms && b.axioms[0]?.title
      ? `可能触及「${b.axioms[0].title}」相关判断偏差，待确认`
      : '核心判断偏差尚待确认';
  }
  if (!b.herNeed) b.herNeed = '需要被看见的投入与回应（待确认）';
  if (!b.hisBoundary) b.hisBoundary = '需要被尊重并说清的边界与责任（待确认）';
  if (!b.keyQuestion) b.keyQuestion = '目前最需要确认的事实或约定是什么？';
  b.rootCause = b.rootAxiom;
  b.longTermPattern = b.midLayerPattern;
  b.turningQuestion = b.keyQuestion;
  b.seedNodes = Array.isArray(b.seedNodes) ? b.seedNodes.slice(0, 12) : [];
  b.axioms = Array.isArray(b.axioms) ? b.axioms.slice(0, 8) : [];
  b.tracedEdgePairs = Array.isArray(b.tracedEdgePairs) ? b.tracedEdgePairs.slice(0, 40) : [];
  b.warnings = uniqueStrings(b.warnings || [], 20);
}

function buildBreachDigest(job) {
  return (job.breaches || []).map(b => {
    const axioms = (b.axioms || [])
      .map(a => `${a.id || ''} ${a.title || ''}`.trim())
      .filter(Boolean)
      .join(' / ');
    return `- ${b.id} ${b.title}（${b.domain}）：surface=${b.surface || b.symptom || '待确认'}；midLayerPattern=${b.midLayerPattern || '待确认'}；rootAxiom=${b.rootAxiom || '待确认'}；crossLinks=${(b.crossLinks || []).join('；') || '无'}；herNeed=${b.herNeed || '待确认'}；hisBoundary=${b.hisBoundary || '待确认'}；keyQuestion=${b.keyQuestion || '待确认'}；axioms=${axioms || '无'}；warnings=${(b.warnings || []).join('；') || '无'}`;
  }).join('\n');
}

function normalizeLedger(raw, job) {
  const r = raw && typeof raw === 'object'
    ? (Array.isArray(raw) ? { sides: raw } : raw)
    : {};
  const sidesArr = Array.isArray(r.sides) ? r.sides : [];
  const giverSrc = (r.giver && typeof r.giver === 'object' ? r.giver : null)
    || (r.her && typeof r.her === 'object' ? r.her : null)
    || (r.giveSide && typeof r.giveSide === 'object' ? r.giveSide : null)
    || (sidesArr[0] && typeof sidesArr[0] === 'object' ? sidesArr[0] : {});
  const receiverSrc = (r.receiver && typeof r.receiver === 'object' ? r.receiver : null)
    || (r.his && typeof r.his === 'object' ? r.his : null)
    || (r.receiveSide && typeof r.receiveSide === 'object' ? r.receiveSide : null)
    || (sidesArr[1] && typeof sidesArr[1] === 'object' ? sidesArr[1] : {});

  const giver = {
    inputs: asStringList(giverSrc.inputs ?? giverSrc.investments ?? giverSrc.items ?? giverSrc.visibleInputs ?? giverSrc.give ?? [], 10),
    unspokenLedger: asStringList(giverSrc.unspokenLedger ?? giverSrc.unspoken_ledger ?? giverSrc.hiddenCosts ?? giverSrc.unspokenExpectations ?? giverSrc.costs ?? [], 8),
    realNeed: asText(giverSrc.realNeed ?? giverSrc.real_need ?? giverSrc.need ?? giverSrc.coreNeed ?? '', '')
  };
  const receiver = {
    gains: asStringList(receiverSrc.gains ?? receiverSrc.received ?? receiverSrc.items ?? receiverSrc.get ?? [], 10),
    recognizedCosts: asStringList(receiverSrc.recognizedCosts ?? receiverSrc.recognized_costs ?? receiverSrc.recognized ?? receiverSrc.costs ?? [], 8),
    boundaryGap: asText(receiverSrc.boundaryGap ?? receiverSrc.boundary_gap ?? receiverSrc.boundary ?? receiverSrc.missingBoundary ?? '', '')
  };

  if (!giver.inputs.length && !giver.unspokenLedger.length && !giver.realNeed) {
    giver.inputs = ['已投入的时间、情绪、解释与照顾成本（以材料可确认部分为准）'];
    giver.unspokenLedger = ['期待对方主动看见并回应，但未明说（待确认）'];
    giver.realNeed = '被看见、被回应，以及边界被尊重';
  }
  if (!receiver.gains.length && !receiver.recognizedCosts.length && !receiver.boundaryGap) {
    receiver.gains = ['相比原约定多得到的照顾、空间或资源（待确认）'];
    receiver.recognizedCosts = ['已经意识到的付出与压力（待确认）'];
    receiver.boundaryGap = '尚未明确承担的责任与边界（待确认）';
  }

  const balance = asText(r.balance ?? r.imbalance ?? r.summary ?? '', '')
    || '账本尚未完全对齐：投入、获得与隐性期待需要分开确认，不能把自愿付出直接算成对方欠债。';
  const unknowns = asStringList(r.unknowns ?? r.pending ?? [], 8);
  const fallbackUnknowns = Array.isArray(job?.unknowns) ? job.unknowns.slice(0, 3) : [];
  return {
    giver,
    receiver,
    balance,
    unknowns: unknowns.length ? unknowns : fallbackUnknowns,
    sides: [
      {
        key: 'giver',
        title: '付出方',
        inputs: giver.inputs,
        unspokenLedger: giver.unspokenLedger,
        realNeed: giver.realNeed
      },
      {
        key: 'receiver',
        title: '接收方',
        gains: receiver.gains,
        recognizedCosts: receiver.recognizedCosts,
        boundaryGap: receiver.boundaryGap
      }
    ]
  };
}

function normalizeCycle(raw) {
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.rings)) arr = raw.rings;
    else if (Array.isArray(raw.steps)) arr = raw.steps;
    else if (raw.title || raw.name || raw.detail) arr = [raw];
  }

  const defaults = [
    { title: '期待没有被说清', detail: '一方默认对方应该懂，另一方没有确认。' },
    { title: '付出被默许为应该', detail: '最初的主动投入逐渐变成理所当然。' },
    { title: '落差被压下', detail: '不舒服没有被及时表达，而是被解释成小事。' },
    { title: '隐性账本开始累积', detail: '给予者暗中记下成本，接收者没有收到明确账单。' },
    { title: '一次小事触发破口', detail: '真正引爆的不是当下事件，而是积累的失衡。' },
    { title: '防御与回避加固闭环', detail: '一方追讨解释，另一方回避或反击，循环继续。' }
  ];

  const out = [];
  for (let i = 0; i < 6; i++) {
    const item = arr[i];
    if (typeof item === 'string') {
      out.push({ step: i + 1, title: sanitizeOut(item), detail: '' });
    } else if (item && typeof item === 'object') {
      const title = asText(item.title ?? item.name ?? item.ring ?? item.stepName ?? item.label, '');
      const detail = asText(item.detail ?? item.description ?? item.desc ?? item.text ?? '', '');
      out.push({
        step: i + 1,
        title: title || defaults[i].title,
        detail: detail || defaults[i].detail
      });
    } else {
      out.push({ step: i + 1, ...defaults[i] });
    }
  }
  return out;
}

function normalizeMirrors(raw) {
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.items)) arr = raw.items;
    else if (raw.her || raw.his) arr = [raw.her, raw.his];
    else if (raw.a || raw.b) arr = [raw.a, raw.b];
    else if (raw.left || raw.right) arr = [raw.left, raw.right];
    else if (raw.one || raw.two) arr = [raw.one, raw.two];
    else if (raw.mirrorA || raw.mirrorB) arr = [raw.mirrorA, raw.mirrorB];
  }

  const defaults = [
    {
      side: '付出方之镜',
      title: '我是在表达需要，还是在等对方猜？',
      reflection: '把已经做过的投入与真正想要的东西分开看：哪些是自愿给予，哪些暗含了必须回报的期待？',
      question: '如果不再用付出换回应，我最需要说清的是什么？'
    },
    {
      side: '接收方之镜',
      title: '我是在接受投入，还是默认了欠债？',
      reflection: '把对方的好意与自己的责任分开看：哪些是对方自愿，哪些需要我明确回应或守住边界？',
      question: '我是否清楚承认了对方的付出，并说明了自己的边界？'
    }
  ];

  const out = [];
  for (let i = 0; i < 2; i++) {
    const item = arr[i];
    if (typeof item === 'string') {
      out.push({ ...defaults[i], title: sanitizeOut(item) });
    } else if (item && typeof item === 'object') {
      out.push({
        side: asText(item.side ?? item.role ?? item.who ?? defaults[i].side, defaults[i].side),
        title: asText(item.title ?? item.name ?? '', defaults[i].title) || defaults[i].title,
        reflection: asText(item.reflection ?? item.description ?? item.content ?? item.text ?? '', defaults[i].reflection) || defaults[i].reflection,
        question: asText(item.question ?? item.ask ?? '', defaults[i].question) || defaults[i].question
      });
    } else {
      out.push({ ...defaults[i] });
    }
  }
  return out;
}

function normalizePath(raw, kind = 'stay') {
  const defaults = kind === 'leave'
    ? {
        title: '如果选择离开/止损',
        premise: '前提是安全问题、持续消耗或边界反复被突破，且对方无意共同修复。',
        steps: [
          '先确保人身与财务安全，保留必要证据',
          '把决定拆成小步：减少依赖、明确退出安排、告知可信赖的人',
          '用简短话术说明决定，不陷入长时间争辩',
          '给自己一个恢复与复盘周期'
        ],
        scripts: [
          '我已经认真考虑过这段关系，也确认过我的边界。现在我需要做出对自己更安全的决定。',
          '这件事我不再继续讨论，后续只沟通必要事务。'
        ],
        risks: ['被愧疚感或对方承诺拉回旧循环', '在情绪高点做不可逆决定'],
        checkpoints: ['安全是否有保障', '是否有人可支持和见证', '退出安排是否具体可执行']
      }
    : {
        title: '如果选择继续',
        premise: '前提是双方愿意把事实、需要与边界重新说清，并接受可验证的小步改变。',
        steps: [
          '先确认一个最关键的未知事实，不急着下结论',
          '把隐性账本摊开：哪些付出是自愿，哪些期待需要明说',
          '约定一个 1-2 周可验证的小步与复盘时间',
          '若再次越界，按事先约定暂停并重新评估'
        ],
        scripts: [
          '我需要把这件事说清楚：事实是……，我的感受是……，我希望……',
          '如果继续，我们需要约定……；如果做不到，我会……'
        ],
        risks: ['对方口头承诺但无持续行动', '自己再次用沉默或额外付出来换和平'],
        checkpoints: ['是否愿意回答关键问题', '是否尊重约定的小步与复盘', '是否出现威胁、控制或暴力风险']
      };

  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const rawSteps = Array.isArray(raw) ? raw : (r.steps ?? r.actions ?? r.todo ?? []);
  const steps = asStringList(rawSteps, 8);
  const scripts = asStringList(r.scripts ?? r.lines ?? [], 8);
  const risks = asStringList(r.risks ?? r.costs ?? [], 6);
  const checkpoints = asStringList(r.checkpoints ?? r.signals ?? [], 6);
  const premise = asText(r.premise ?? r.condition ?? r.why ?? (typeof raw === 'string' ? raw : ''), '');
  return {
    title: asText(r.title ?? r.name, '') || defaults.title,
    premise: premise || defaults.premise,
    steps: steps.length ? steps : defaults.steps,
    scripts: scripts.length ? scripts : defaults.scripts,
    risks: risks.length ? risks : defaults.risks,
    checkpoints: checkpoints.length ? checkpoints : defaults.checkpoints
  };
}

function normalizeScripts(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.items)) list = raw.items;
    else if (Array.isArray(raw.scripts)) list = raw.scripts;
    else if (raw.text || raw.script || raw.line || raw.scene) list = [raw];
    else {
      const t = asText(raw, '');
      if (t) list = [t];
    }
  } else if (typeof raw === 'string') {
    list = [raw];
  }

  const out = [];
  for (const item of list) {
    if (out.length >= 10) break;
    if (typeof item === 'string') {
      const text = sanitizeOut(item.trim());
      if (text) out.push({ scene: '通用边界表达', text, purpose: '' });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const text = asText(item.text ?? item.script ?? item.line ?? item.say ?? item.content ?? '', '');
    if (!text) continue;
    out.push({
      scene: asText(item.scene ?? item.scenario ?? item.when ?? item.title ?? '', '通用边界表达') || '通用边界表达',
      text,
      purpose: asText(item.purpose ?? item.why ?? item.note ?? '', '')
    });
  }

  if (!out.length) {
    return [
      { scene: '需要确认事实时', text: '我想先把事实核对清楚：你当时的意思是……，对吗？', purpose: '避免脑补动机，把猜测变成可确认的问题。' },
      { scene: '表达投入与落差时', text: '这件事里我投入了……，但我当时没有说清我的期待是……。', purpose: '把隐性账本摊开，而不是翻旧账。' },
      { scene: '提出边界时', text: '如果继续，我需要……；如果做不到，我会……。', purpose: '让边界具体、可执行、可验证。' },
      { scene: '情绪升高时', text: '我现在需要暂停一下，等我们都冷静后再继续谈。', purpose: '防止在情绪高点说出不可逆的话。' }
    ];
  }
  return out;
}

function normalizeAnchors(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.items)) list = raw.items;
    else if (Array.isArray(raw.anchors)) list = raw.anchors;
    else if (raw.title || raw.action) list = [raw];
  }

  const defaults = [
    { title: '先停一下', action: '不在情绪最高点做留下或离开的决定。', note: '给自己至少 24 小时冷静窗口。' },
    { title: '分清事实与猜测', action: '把已发生的事实、自己的感受、对对方的猜测分三栏写下来。', note: '猜测只作为问题，不作为结论。' },
    { title: '只问一个关键问题', action: '围绕最核心破口，只问一个可确认的问题，不急着追责。', note: '听回答，也观察行动。' },
    { title: '约定一个可验证的小步', action: '把下一步缩到 1-2 周内可观察的改变，并约定复盘时间。', note: '没有行动的改变，不当作已修复。' }
  ];

  const out = [];
  for (let i = 0; i < 4; i++) {
    const item = list[i];
    if (typeof item === 'string') {
      const text = sanitizeOut(item.trim());
      out.push({ title: text || defaults[i].title, action: text || defaults[i].action, note: defaults[i].note });
    } else if (item && typeof item === 'object') {
      const title = asText(item.title ?? item.name ?? '', defaults[i].title) || defaults[i].title;
      const action = asText(item.action ?? item.detail ?? item.text ?? item.description ?? '', defaults[i].action) || defaults[i].action;
      const note = asText(item.note ?? item.tip ?? item.reminder ?? '', defaults[i].note) || defaults[i].note;
      out.push({ title, action, note });
    } else {
      out.push({ ...defaults[i] });
    }
  }
  return out;
}

function buildDefaultSummary(job) {
  const core = job.coreBreach || (Array.isArray(job.breaches) ? job.breaches[0] : null);
  if (core?.title) {
    return sanitizeOut(`核心脉络指向「${core.title}」：表面是具体事件，深层是未被说清的期待、投入账本与边界错位，需要先确认关键事实再决定下一步。`);
  }
  return '当前材料已拆解出若干关系破口，核心是期待、投入与边界之间的错位；需继续以事实和待确认问题为准。';
}

function buildModelPrompt(job) {
  const breachDigest = buildBreachDigest(job);
  const timelineDigest = (job.timeline || [])
    .map(n => `${n.index}. [${n.timeTag}] ${n.event} (safetyScore=${n.safetyScore})`)
    .join('\n');
  return `${getAnalysisModeGuidance(job)}\n\n根据以下已完成两轮公理溯源的破口，综合生成双面投入账本、6 环恶性闭环、两面镜子和整体脉络。严格依据材料，不确定处标注待确认。\n\n【破口溯源摘要】\n${breachDigest}\n\n【时间轴摘要】\n${timelineDigest}\n\n请严格返回合法 JSON：\n{\n  "summary": "整体脉络(<=140字)",\n  "sharedRoots": ["跨破口共同根因"],\n  "timelineChain": ["从早期到当下的演化步骤"],\n  "ledger": {\n    "giver": {"inputs": ["可见投入"], "unspokenLedger": ["隐性记账/未说期待"], "realNeed": "真正需要"},\n    "receiver": {"gains": ["相比原约定多得到的"], "recognizedCosts": ["已意识到的成本"], "boundaryGap": "边界缺口"},\n    "balance": "账本失衡点",\n    "unknowns": ["账本中待确认项"]\n  },\n  "cycle": [\n    {"step": 1, "title": "第1环", "detail": "如何发生"}\n  ],\n  "mirrors": [\n    {"side": "付出方之镜", "title": "镜子标题", "reflection": "照见什么", "question": "关键自问"},\n    {"side": "接收方之镜", "title": "镜子标题", "reflection": "照见什么", "question": "关键自问"}\n  ],\n  "actionBoundaries": ["可落地的小步边界"]\n}\n要求：cycle 必须恰好 6 环；mirrors 必须恰好 2 面；不要把投入算成道德债务，未知项要标注。`;
}

function applyModel(job, raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  job.summary = asText(s.summary ?? s.overview ?? '', '') || job.summary || buildDefaultSummary(job);
  job.sharedRoots = asStringList(s.sharedRoots ?? s.shared_roots ?? [], 8);
  if (!job.sharedRoots.length) {
    job.sharedRoots = uniqueStrings((job.breaches || []).map(b => b.rootAxiom).filter(Boolean), 8);
  }
  job.timelineChain = asStringList(s.timelineChain ?? s.timeline_chain ?? [], 12);
  if (!job.timelineChain.length) {
    job.timelineChain = (job.timeline || []).slice(0, 6).map(n => `${n.timeTag}：${n.event}`);
  }
  job.actionBoundaries = asStringList(s.actionBoundaries ?? s.action_boundaries ?? [], 10);
  job.ledger = normalizeLedger(s.ledger ?? s.investmentLedger ?? s.investment_ledger, job);
  job.cycle = normalizeCycle(s.cycle ?? s.viciousCycle ?? s.vicious_cycle ?? s.loop ?? []);
  job.mirrors = normalizeMirrors(s.mirrors ?? s.mirror ?? []);
  if (job.ledger?.unknowns?.length) {
    job.unknowns = uniqueStrings([...(job.unknowns || []), ...job.ledger.unknowns], 16);
  }
}

function buildDefaultDirectVerdict(job) {
  const core = job.coreBreach || (Array.isArray(job.breaches) ? job.breaches[0] : null);
  if (core?.title) {
    return sanitizeOut(`从材料看，最需要处理的不是「谁更坏」，而是「${core.title}」背后的期待、投入与边界错位。先确认关键事实，再决定继续修复还是止损。`);
  }
  return '从材料看，核心是期待、投入与边界错位；先确认事实，再决定继续修复还是止损。';
}

function buildStrategyPrompt(job) {
  const digest = JSON.stringify({
    summary: job.summary,
    breaches: (job.breaches || []).map(b => ({
      title: b.title,
      surface: b.surface,
      midLayerPattern: b.midLayerPattern,
      rootAxiom: b.rootAxiom,
      herNeed: b.herNeed,
      hisBoundary: b.hisBoundary,
      keyQuestion: b.keyQuestion
    })),
    ledger: job.ledger,
    cycle: job.cycle,
    mirrors: job.mirrors,
    unknowns: job.unknowns
  }, null, 2);
  return `${getAnalysisModeGuidance(job)}\n\n请基于以下分析，生成面向当事人的直答、双路径剧本、边界话术、4 项当下锚点与收尾金句。语言要清醒、温和、具体，不灌鸡汤，不替当事人下绝对结论，不把任何一方写成坏人。\n\n【结构化分析】\n${digest}\n\n请严格返回合法 JSON：\n{\n  "directVerdict": "直接回答当事人最关心的问题(<=160字)",\n  "paths": {\n    "stay": {"title": "如果选择继续", "premise": "继续的前提", "steps": ["可执行步骤"], "scripts": ["可用话术"], "risks": ["主要风险"], "checkpoints": ["观察/复盘点"]},\n    "leave": {"title": "如果选择离开/止损", "premise": "止损的前提", "steps": ["可执行步骤"], "scripts": ["可用话术"], "risks": ["主要风险"], "checkpoints": ["观察/复盘点"]}\n  },\n  "scripts": [\n    {"scene": "使用场景", "text": "可以直接说的话术", "purpose": "目的"}\n  ],\n  "anchors": [\n    {"title": "锚点标题", "action": "当下可做的动作", "note": "提醒"}\n  ],\n  "closing": "收尾金句(<=40字)"\n}\n要求：anchors 必须恰好 4 项；若存在安全风险，话术中要优先建议确保安全与寻求支持。`;
}

function applyStrategy(job, raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  job.directVerdict = asText(s.directVerdict ?? s.directAnswer ?? s.verdict ?? '', '') || buildDefaultDirectVerdict(job);
  const rawPaths = s.paths && typeof s.paths === 'object' ? s.paths : {};
  job.paths = {
    stay: normalizePath(rawPaths.stay ?? rawPaths.continue ?? rawPaths.keep ?? s.stayPath, 'stay'),
    leave: normalizePath(rawPaths.leave ?? rawPaths.exit ?? rawPaths.stop ?? s.leavePath, 'leave')
  };
  job.scripts = normalizeScripts(s.scripts ?? s.boundaryScripts ?? s.boundary_scripts ?? []);
  job.anchors = normalizeAnchors(s.anchors ?? s.currentAnchors ?? s.current_anchors ?? []);
  job.closing = asText(s.closing ?? s.closingLine ?? s.closing_line ?? '', '') || '先看清边界，再决定去留；你不需要用更多的委屈来证明爱。';
  if (!Array.isArray(job.actionBoundaries) || !job.actionBoundaries.length) {
    job.actionBoundaries = (job.anchors || []).map(a => sanitizeOut(`${a.title}：${a.action}`));
  }
}

function collectAbsoluteAssertions(job) {
  const texts = [
    job.directVerdict,
    job.closing,
    job.summary,
    ...(job.anchors || []).map(a => `${a.title || ''} ${a.action || ''}`),
    ...(job.breaches || []).map(b => `${b.surface || ''} ${b.midLayerPattern || ''} ${b.rootAxiom || ''}`),
    ...((job.paths?.stay?.steps) || []),
    ...((job.paths?.leave?.steps) || [])
  ].join('\n');
  const re = /(一定|必然|肯定|绝对是|毫无疑问|百分之百)/g;
  const found = new Set();
  let m;
  while ((m = re.exec(texts)) && found.size < 6) {
    found.add(m[1]);
  }
  return Array.from(found);
}

function buildCriticPrompt(job) {
  const digest = JSON.stringify({
    title: job.title,
    facts: job.facts,
    timeline: (job.timeline || []).map(n => `[${n.timeTag}] ${n.event} (safetyScore=${n.safetyScore})`),
    breaches: (job.breaches || []).map(b => ({
      title: b.title,
      surface: b.surface,
      midLayerPattern: b.midLayerPattern,
      rootAxiom: b.rootAxiom,
      herNeed: b.herNeed,
      hisBoundary: b.hisBoundary,
      keyQuestion: b.keyQuestion
    })),
    ledger: job.ledger,
    cycle: job.cycle,
    mirrors: job.mirrors,
    directVerdict: job.directVerdict,
    paths: job.paths,
    scripts: job.scripts,
    anchors: job.anchors,
    closing: job.closing,
    unknowns: job.unknowns
  }, null, 2);
  return `你是独立质检员，不参与前面写作。请审查以下关系分析草稿，检查：1) 是否把猜测写成确定事实（臆测断言）；2) 是否出现禁用词或内部旧称；3) 是否遗漏安全提醒；4) 是否明确标注未知项/待确认项。只输出合法 JSON。\n\n【草稿摘要】\n${digest}\n\n返回：\n{\n  "criticNotes": ["质检备注"],\n  "speculationFlags": ["发现的具体臆测断言"],\n  "missingSafetyNotice": false,\n  "unknowns": ["建议补充的未知项"],\n  "riskLevel": "low|medium|high",\n  "safetyNotice": "安全提醒文本"\n}`;
}

function applyCritic(job, raw) {
  const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const notes = [];
  const pushNote = (msg) => {
    const t = sanitizeOut(msg);
    if (t && !notes.includes(t)) notes.push(t);
  };

  const hadBanned = hasBannedWordInAnalysis(job);
  if (hadBanned) {
    pushNote('【敏感词】检测到禁用词，已在交付前统一清理为「知识星图」。');
  }

  const llmNotes = asStringList(s.criticNotes ?? s.notes ?? [], 12);
  for (const n of llmNotes) {
    pushNote(/^\[|^【/.test(n) ? n : `【自审】${n}`);
  }

  const specFlags = asStringList(s.speculationFlags ?? s.speculations ?? s.speculation_flags ?? [], 8);
  for (const f of specFlags) {
    pushNote(`【臆测自审】${f}`);
  }

  const absoluteMatches = collectAbsoluteAssertions(job);
  if (absoluteMatches.length) {
    pushNote(`【绝对化表述】检测到「${absoluteMatches.join('、')}」等绝对化措辞，请以事实与待确认问题为准复核。`);
  }

  const missingSafety = !String(job.safetyNotice || '').trim()
    || s.missingSafetyNotice === true
    || s.missing_safety_notice === true;
  if (missingSafety) {
    pushNote('【安全提醒】原稿未显式包含安全提醒，已在报告中补充。');
  }
  const llmSafety = asText(s.safetyNotice ?? s.safety_notice ?? '', '');
  job.safetyNotice = llmSafety || asText(job.safetyNotice, '') || DEFAULT_SAFETY_NOTICE;

  const llmUnknowns = asStringList(s.unknowns ?? s.unknownItems ?? s.unknown_items ?? [], 8);
  if (llmUnknowns.length) {
    job.unknowns = uniqueStrings([...(job.unknowns || []), ...llmUnknowns], 16);
  }
  if (!Array.isArray(job.unknowns) || !job.unknowns.length) {
    pushNote('【未知项】原稿未标注未知项，已补充待确认事项。');
    job.unknowns = ['材料中未明确说明的时间点、承诺细节与双方真实意图仍需确认'];
  }

  job.riskLevel = asText(s.riskLevel ?? s.risk_level ?? '', job.riskLevel || '') || 'unknown';
  if (!notes.length) {
    pushNote('自审通过：未发现禁用词、安全提醒缺失或未知项遗漏；继续以客观事实与待确认问题为准。');
  }
  job.criticNotes = notes.slice(0, 20);
  sanitizeAnalysisFields(job);
}

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

function bulletList(items, fallback = '- 暂无') {
  const list = asStringList(items, 30);
  return list.length ? list.map(x => `- ${x}`).join('\n') : fallback;
}

function buildMarkdownReport(job) {
  const lines = [];
  const title = asText(job.title, '关系脉络分析');
  lines.push(`# ${title}`);
  lines.push('');
  if (job.directVerdict) {
    lines.push(`> **直答**：${asText(job.directVerdict)}`);
    lines.push('');
  }
  lines.push(`**安全提醒**：${asText(job.safetyNotice, DEFAULT_SAFETY_NOTICE)}`);
  lines.push('');
  lines.push('## 一、整体脉络');
  lines.push(asText(job.summary, '已完成关系脉络分析。'));
  lines.push('');
  lines.push('## 二、客观事实与原有约定');
  lines.push('### 已陈述的客观事实');
  lines.push(bulletList(job.facts));
  lines.push('');
  lines.push('### 原有约定或隐含期待');
  lines.push(bulletList(job.agreements));
  lines.push('');
  lines.push('## 三、${job.timeline.length} 个时间节点与相对安全趋势');
  lines.push('| 节点 | 时间/阶段 | 事件 | safetyScore | 相对趋势 |');
  lines.push('|---|---|---|---|---|');
  for (const n of job.timeline || []) {
    const delta = Number(n.safetyDelta || 0);
    const trend = delta > 0 ? `+${delta} 上升` : delta < 0 ? `${delta} 下降` : '0 平稳';
    lines.push(`| ${n.index || ''} | ${mdCell([n.timeTag, n.time].filter(Boolean).join(' / '))} | ${mdCell(n.event)} | ${n.safetyScore} | ${mdCell(trend)} |`);
  }
  lines.push('');
  lines.push('## 四、关键原话切片');
  if (Array.isArray(job.quoteCards) && job.quoteCards.length) {
    for (const q of job.quoteCards) {
      const extra = [
        q.context ? `语境：${asText(q.context)}` : '',
        q.signal ? `信号：${asText(q.signal)}` : ''
      ].filter(Boolean).join('；');
      lines.push(`- **${asText(q.speaker, '材料原话')}**：「${asText(q.quote)}」${extra ? `（${extra}）` : ''}`);
    }
  } else {
    lines.push('- 暂无可确认的原话切片，需补充直接引语。');
  }
  lines.push('');
  lines.push('## 五、核心破口与两轮公理溯源');
  if (job.coreBreach) {
    lines.push(`**核心破口**：${asText(job.coreBreach.id, '')} ${asText(job.coreBreach.title)} —— ${asText(job.coreBreach.summary)}`);
    lines.push('');
  }
  for (const b of job.breaches || []) {
    lines.push(`### ${asText(b.id, '')} · ${asText(b.title)}（${asText(b.domain)}）`);
    lines.push(`- 表面现象：${asText(b.surface || b.symptom, '待确认')}`);
    lines.push(`- 中层模式：${asText(b.midLayerPattern || b.longTermPattern, '待确认')}`);
    lines.push(`- 根公理/核心判断偏差：${asText(b.rootAxiom || b.rootCause, '待确认')}`);
    lines.push(`- 交叉关联：${Array.isArray(b.crossLinks) && b.crossLinks.length ? b.crossLinks.join('；') : '待确认'}`);
    lines.push(`- 她/付出方需要：${asText(b.herNeed, '待确认')}`);
    lines.push(`- 他/接收方边界：${asText(b.hisBoundary, '待确认')}`);
    lines.push(`- 关键确认问题：${asText(b.keyQuestion || b.turningQuestion, '待确认')}`);
    if (Array.isArray(b.axioms) && b.axioms.length) {
      lines.push(`- 公理库依据：${b.axioms.map(a => `[${a.id || '?'}] ${a.title || ''}`).join('；')}`);
    }
    if (Array.isArray(b.warnings) && b.warnings.length) {
      lines.push(`- 待确认/警告：${b.warnings.join('；')}`);
    }
    lines.push('');
  }

  lines.push('## 六、双面投入账本');
  const ledger = job.ledger || {};
  const giver = ledger.giver || {};
  const receiver = ledger.receiver || {};
  lines.push('### 付出方 / 给予者');
  lines.push(`- 可见投入：${asStringList(giver.inputs, 10).join('；') || '待确认'}`);
  lines.push(`- 隐性记账与未说期待：${asStringList(giver.unspokenLedger, 8).join('；') || '待确认'}`);
  lines.push(`- 真正需要：${asText(giver.realNeed, '待确认')}`);
  lines.push('');
  lines.push('### 接收方');
  lines.push(`- 相比原约定多得到的：${asStringList(receiver.gains, 10).join('；') || '待确认'}`);
  lines.push(`- 已意识到的成本：${asStringList(receiver.recognizedCosts, 8).join('；') || '待确认'}`);
  lines.push(`- 边界缺口：${asText(receiver.boundaryGap, '待确认')}`);
  lines.push('');
  lines.push(`**账本失衡点**：${asText(ledger.balance, '待确认')}`);
  if (Array.isArray(ledger.unknowns) && ledger.unknowns.length) {
    lines.push(`**账本待确认项**：${ledger.unknowns.join('；')}`);
  }
  lines.push('');

  lines.push('## 七、6 环恶性闭环');
  (job.cycle || []).forEach((c, idx) => {
    lines.push(`${c.step || idx + 1}. **${asText(c.title)}**：${asText(c.detail, '待确认')}`);
  });
  lines.push('');

  lines.push('## 八、两面镜子');
  (job.mirrors || []).forEach(m => {
    lines.push(`- **${asText(m.side)} · ${asText(m.title)}**：${asText(m.reflection)}${m.question ? ` 关键自问：${asText(m.question)}` : ''}`);
  });
  lines.push('');

  lines.push('## 九、策略与双路径剧本');
  lines.push('### 直答');
  lines.push(asText(job.directVerdict, '待确认'));
  lines.push('');
  for (const [key, fallbackLabel] of [['stay', '如果选择继续'], ['leave', '如果选择离开/止损']]) {
    const p = job.paths?.[key];
    if (!p) continue;
    lines.push(`### ${asText(p.title, fallbackLabel)}`);
    if (p.premise) lines.push(`- 前提：${asText(p.premise)}`);
    if (Array.isArray(p.steps) && p.steps.length) {
      lines.push('- 步骤：');
      p.steps.forEach(s => lines.push(`  - ${asText(s)}`));
    }
    if (Array.isArray(p.scripts) && p.scripts.length) {
      lines.push('- 可用话术：');
      p.scripts.forEach(s => lines.push(`  - ${asText(s)}`));
    }
    if (Array.isArray(p.risks) && p.risks.length) {
      lines.push('- 主要风险：');
      p.risks.forEach(s => lines.push(`  - ${asText(s)}`));
    }
    if (Array.isArray(p.checkpoints) && p.checkpoints.length) {
      lines.push('- 观察/复盘点：');
      p.checkpoints.forEach(s => lines.push(`  - ${asText(s)}`));
    }
    lines.push('');
  }

  if (job.riskLevel === 'high') lines.push('## 十、安全优先',job.safetyNotice || DEFAULT_SAFETY_NOTICE);
  else lines.push('## 十、边界话术');
  for (const s of job.scripts || []) {
    if (typeof s === 'string') {
      lines.push(`- 「${sanitizeOut(s)}」`);
    } else if (s && typeof s === 'object') {
      const scene = asText(s.scene, '通用表达');
      const text = asText(s.text ?? s.script ?? s.line, '');
      const purpose = asText(s.purpose, '');
      lines.push(`- **${scene}**：「${text}」${purpose ? `（目的：${purpose}）` : ''}`);
    }
  }
  lines.push('');

  lines.push('## 十一、4 项当下锚点');
  (job.anchors || []).forEach((a, i) => {
    lines.push(`${i + 1}. **${asText(a.title)}**：${asText(a.action)}${a.note ? `（${asText(a.note)}）` : ''}`);
  });
  lines.push('');

  lines.push('## 十二、仍需确认的未知项');
  lines.push(bulletList(job.unknowns));
  lines.push('');
  lines.push('## 十三、自审质检备注');
  lines.push(bulletList(job.criticNotes, '- 自审未记录额外问题。'));
  lines.push('');

  lines.push('## 收尾');
  lines.push(asText(job.closing, '先看清边界，再决定去留。'));
  return sanitizeOut(lines.join('\n'));
}

function buildStoryDeck(job) {
  const generatedAt = new Date().toISOString();
  const timeline = Array.isArray(job.timeline) ? job.timeline : [];
  const firstScore = timeline.length ? timeline[0].safetyScore : null;
  const lastScore = timeline.length ? timeline[timeline.length - 1].safetyScore : null;
  const deck = {
    version: 'xuzhiyan-relation-story-deck/v2',
    protocol: 'xuzhiyan-relation-report/v2',
    jobId: job.id,
    title: asText(job.title, '关系脉络分析'),
    subtitle: asText(job.summary, '') || asText(job.directVerdict, '') || '关系脉络深度分析',
    depth: job.depth,
    analysisMode: normalizeAnalysisMode(job.analysisMode),
    riskLevel: job.riskLevel || 'none',
    generatedAt,
    theme: 'warm-clear',
    summary: job.summary,
    directVerdict: job.directVerdict,
    verdict: job.directVerdict,
    safetyNotice: job.safetyNotice,
    facts: job.facts,
    agreements: job.agreements,
    unknowns: job.unknowns,
    timeline,
    quoteCards: job.quoteCards,
    quotes: job.quoteCards,
    coreBreach: job.coreBreach,
    breaches: job.breaches,
    ledger: job.ledger,
    cycle: job.cycle,
    mirrors: job.mirrors,
    paths: job.paths,
    scripts: job.scripts,
    anchors: job.anchors,
    closing: job.closing,
    criticNotes: job.criticNotes,
    sharedRoots: job.sharedRoots,
    timelineChain: job.timelineChain,
    actionBoundaries: job.actionBoundaries,
    graphTrace: job.graphTrace,
    metrics: {
      breachCount: Array.isArray(job.breaches) ? job.breaches.length : 0,
      timelineNodes: timeline.length,
      quoteCards: Array.isArray(job.quoteCards) ? job.quoteCards.length : 0,
      safetyStart: firstScore,
      safetyEnd: lastScore,
      safetyDelta: firstScore != null && lastScore != null ? lastScore - firstScore : null
    },
    meta: {
      jobId: job.id,
      depth: job.depth,
      analysisMode: normalizeAnalysisMode(job.analysisMode),
      riskLevel: job.riskLevel || 'none',
      createdAt: job.createdAt,
      generatedAt,
      protocol: 'xuzhiyan-relation-report/v2'
    },
    sections: [],
    slides: []
  };

  deck.sections = [
    { key: 'verdict', title: '直答', type: 'verdict', text: job.directVerdict, safetyNotice: job.safetyNotice },
    { key: 'facts', title: '客观事实', type: 'facts', items: job.facts },
    { key: 'timeline', title: '11 节点时间轴', type: 'timeline', items: timeline },
    { key: 'quotes', title: '关键原话切片', type: 'quotes', items: job.quoteCards },
    { key: 'breaches', title: '核心破口与公理溯源', type: 'breaches', items: job.breaches },
    { key: 'ledger', title: '双面投入账本', type: 'ledger', data: job.ledger },
    { key: 'cycle', title: '6 环恶性闭环', type: 'cycle', items: job.cycle },
    { key: 'mirrors', title: '两面镜子', type: 'mirrors', items: job.mirrors },
    { key: 'paths', title: '双路径剧本', type: 'paths', data: job.paths },
    { key: 'scripts', title: '边界话术', type: 'scripts', items: job.scripts },
    { key: 'anchors', title: '4 项当下锚点', type: 'anchors', items: job.anchors },
    { key: 'closing', title: '收尾', type: 'closing', text: job.closing },
    {
      key: 'critic',
      title: '自审与未知项',
      type: 'critic',
      data: { criticNotes: job.criticNotes, unknowns: job.unknowns, safetyNotice: job.safetyNotice }
    }
  ];
  deck.slides = deck.sections.map(section => ({ ...section }));
  return deck;
}

function buildAiHandoff(job, storyDeck) {
  return {
    protocol: 'xuzhiyan-relation-report/v2',
    jobId: job.id,
    title: job.title,
    depth: job.depth,
    analysisMode: normalizeAnalysisMode(job.analysisMode),
    generatedAt: new Date().toISOString(),
    summary: job.summary,
    directVerdict: job.directVerdict,
    safetyNotice: job.safetyNotice,
    facts: job.facts,
    agreements: job.agreements,
    unknowns: job.unknowns,
    timeline: job.timeline,
    quoteCards: job.quoteCards,
    coreBreach: job.coreBreach,
    breaches: (job.breaches || []).map(b => ({
      id: b.id,
      title: b.title,
      domain: b.domain,
      symptom: b.symptom,
      surface: b.surface,
      midLayerPattern: b.midLayerPattern,
      rootAxiom: b.rootAxiom,
      crossLinks: b.crossLinks,
      herNeed: b.herNeed,
      hisBoundary: b.hisBoundary,
      keyQuestion: b.keyQuestion,
      rootCause: b.rootCause,
      longTermPattern: b.longTermPattern,
      turningQuestion: b.turningQuestion,
      axioms: (b.axioms || []).map(a => ({ id: a.id, title: a.title, statement: a.statement })),
      seedNodes: b.seedNodes,
      vectorMode: b.vectorMode,
      matchedArticle: b.matchedArticle,
      warnings: b.warnings
    })),
    ledger: job.ledger,
    cycle: job.cycle,
    mirrors: job.mirrors,
    paths: job.paths,
    scripts: job.scripts,
    anchors: job.anchors,
    closing: job.closing,
    criticNotes: job.criticNotes,
    riskLevel: job.riskLevel || null,
    sharedRoots: job.sharedRoots,
    timelineChain: job.timelineChain,
    actionBoundaries: job.actionBoundaries,
    graphTrace: {
      seedNodes: job.graphTrace?.seedNodes || [],
      domains: job.graphTrace?.domains || []
    },
    visualHtmlAvailable: Boolean(job.hasVisualHtml),
    storyDeckVersion: storyDeck?.version || 'xuzhiyan-relation-story-deck/v2',
    guidanceForHostAI: '请把这份报告当作基于公开公理库与用户材料生成的脉络参考：先用温和自然的口吻回应用户最在意的处境，严格区分客观事实、推测与未知项；涉及安全风险时先给安全提醒；每次只抛出 1 个最关键的确认问题，不要替用户擅自下定论，也不要把投入与回报算成道德债务。'
  };
}

async function runPipeline(jobId, runId, llmConfig) {
  if (runningJobs.has(jobId)) return;
  runningJobs.add(jobId);
  const controller = new AbortController();
  jobAbortControllers.set(jobId, controller);
  let job = null;
  const watch = setInterval(() => {
    if (!job || controller.signal.aborted) return;
    try {
      if (!currentAttempt(job)) controller.abort(createAbortError('任务已变更'));
    } catch(err) { auditFailure('report.check',err); }
  }, 1000);
  watch.unref?.();
  try {
    job = readRecord(jobId);
    if (!job || job.execution?.id !== runId || job.status !== 'queued') return;

    ensureStages(job);
    job.status = 'running';
    job.progress = 0;
    job.error = null;
    saveJob(job);
    emitJob(job.id, 'progress', {
      id: job.id,
      status: job.status,
      progress: 0,
      stages: job.stages,
      log: '开始 6 阶段深度分析',
      breachCount: Array.isArray(job.breaches) ? job.breaches.length : 0
    });

    let kb = null;
    try {
      kb = await getKnowledgeIndex();
    } catch (err) {
      pushWarning(job, `知识索引加载失败：${sanitizeOut(err?.message || String(err))}；将使用回退结构继续。`);
    }

    const searchPublicKnowledge = (query, topK) => {
      try {
        if (kb && typeof kb.searchPublicKnowledge === 'function') {
          return kb.searchPublicKnowledge(query, topK);
        }
        return { nodes: [], claims: [] };
      } catch (err) {
        pushWarning(job, `公理库检索失败：${sanitizeOut(err?.message || String(err))}；已使用空结果回退。`);
        return { nodes: [], claims: [] };
      }
    };

    const traceCausalPaths = (seedIds, maxDepth, maxNodes) => {
      try {
        if (kb && typeof kb.traceCausalPaths === 'function') {
          return kb.traceCausalPaths(seedIds, maxDepth, maxNodes);
        }
        return { seedIds, nodes: [], edgePairs: [], usedWasm: false };
      } catch (err) {
        pushWarning(job, `公理库路径追踪失败：${sanitizeOut(err?.message || String(err))}；已使用空路径回退。`);
        return { seedIds, nodes: [], edgePairs: [], usedWasm: false };
      }
    };

    const isDeep = job.depth === 'deep';


    // Stage 1: breakdown
    updateStage(job, 'breakdown', 'running', '正在分离客观事实、时间线、原话切片与核心破口…', 6);
    const s1 = await safeCallJson(job, {
      system: BREAKDOWN_SYSTEM,
      prompt: buildBreakdownPrompt(job, isDeep),
      effort: isDeep ? 'medium' : 'low',
      maxTokens: isDeep ? 3600 : 2600,
      llmConfig
    });
    applyBreakdown(job, s1, isDeep);
    updateStage(job, 'breakdown', 'done', `已拆解 ${job.breaches.length} 个核心破口、${job.timeline.length} 个时间节点与 ${job.quoteCards.length} 张原话卡，开始逐破口溯源`, 24);

    // Stage 2: trace
    updateStage(job, 'trace', 'running', '正在结合真实图谱与公理库，逐个破口做两轮公理溯源…', 28);
    const allSeeds = new Set();
    const allHighlightNodes = new Set(['W']);
    const allEdges = [];

    for (let i = 0; i < job.breaches.length; i++) {
      const b = job.breaches[i];
      throwIfJobAborted(job.id);
      const pctBase = 28 + Math.round(((i + 0.5) / Math.max(1, job.breaches.length)) * 34);
      const searchQ = `${b.searchQuery || b.title || ''} ${b.followUpHint || ''} ${b.surface || b.symptom || ''} ${b.title || ''}`.trim() || b.title || '关系破口';

      let hits = { nodes: [], claims: [] };
      try {
        const found = searchPublicKnowledge(searchQ, isDeep ? 6 : 4);
        if (found && typeof found === 'object') {
          hits = {
            nodes: Array.isArray(found.nodes) ? found.nodes : [],
            claims: Array.isArray(found.claims) ? found.claims : []
          };
        }
      } catch {}

      let realGraph = null;
      try {
        realGraph = await searchRealGraph(searchQ, isDeep ? 6 : 4, getJobSignal(job.id));
      } catch {}
      throwIfJobAborted(job.id);

      const realSeeds = (Array.isArray(realGraph?.seeds) ? realGraph.seeds : [])
        .map(s => (typeof s === 'string' ? s : (s?.id || s?.nodeId || s?.key)))
        .filter(Boolean);
      const hitNodeIds = hits.nodes.map(n => n?.id).filter(Boolean);
      const seedIds = Array.from(new Set([...realSeeds, ...hitNodeIds])).slice(0, 6);
      if (!seedIds.length) seedIds.push('W');

      let traced = null;
      try {
        traced = traceCausalPaths(seedIds, isDeep ? 3 : 2, isDeep ? 48 : 30);
      } catch {}
      const tracedSeedIds = Array.isArray(traced?.seedIds) ? traced.seedIds.filter(Boolean) : seedIds;
      const tracedNodes = Array.isArray(traced?.nodes) ? traced.nodes : [];
      const tracedEdgePairs = Array.isArray(traced?.edgePairs) ? traced.edgePairs : [];

      b.seedNodes = tracedSeedIds.slice(0, 12);
      b.usedWasm = Boolean(traced?.usedWasm);
      b.vectorMode = realGraph?.vectorMode || 'lexical';
      b.matchedArticle = realGraph?.title || null;
      b.warnings = Array.isArray(b.warnings) ? b.warnings : [];
      if (!realGraph || realGraph.ready===false) {
        if (!job.warnings.includes('部分资料暂时无法读取，本次使用了内置资料'))pushWarning(job,'部分资料暂时无法读取，本次使用了内置资料');
        b.warnings.push('真实图谱检索未返回结果，已使用公理库与本地索引回退。');
      }
      for (const w of asStringList(realGraph?.warnings ?? [], 6)) {
        if (w==='caritas_claims_empty') continue;
        const note='部分延伸资料暂时不可用';
        if (!b.warnings.includes(note)) b.warnings.push(note);
        if (!job.warnings.includes(note)) pushWarning(job,note);
      }

      const realClaims = Array.isArray(realGraph?.caritasClaims) ? realGraph.caritasClaims : [];
      const axiomCandidates = [
        ...realClaims.map(c => ({
          id: c?.id || c?.key || '',
          title: c?.title || c?.label || '',
          statement: c?.statement || c?.claim || c?.text || ''
        })),
        ...hits.claims.map(c => ({
          id: c?.id || c?.key || '',
          title: c?.label || c?.title || '',
          statement: c?.statement || c?.claim || c?.text || ''
        })),
        ...hits.nodes.map(n => ({
          id: n?.id || '',
          title: n?.title || '',
          statement: n?.claim || n?.statement || ''
        }))
      ].filter(a => a.id && (a.title || a.statement));

      const dedupedAxioms = [];
      for (const a of axiomCandidates) {
        if (!dedupedAxioms.some(x => x.id === a.id)) {
          dedupedAxioms.push({
            id: sanitizeOut(a.id),
            title: sanitizeOut(a.title || a.id),
            statement: sanitizeOut(a.statement || '')
          });
        }
        if (dedupedAxioms.length >= 6) break;
      }
      if (!dedupedAxioms.length) {
        dedupedAxioms.push({ id: 'W', title: '选择去爱', statement: '以负责与尊重为前提的基础起点' });
      }
      b.axioms = dedupedAxioms;
      b.tracedEdgePairs = tracedEdgePairs.slice(0, 40);

      for (const id of tracedSeedIds) allSeeds.add(id);
      for (const tn of tracedNodes.slice(0, 26)) {
        const nid = typeof tn === 'string' ? tn : (tn?.id || tn?.nodeId);
        if (nid) allHighlightNodes.add(nid);
      }
      for (const pair of tracedEdgePairs.slice(0, 28)) allEdges.push(pair);

      const refs1 = buildTraceRefsText(b, realGraph);
      const t1 = await safeCallJson(job, {
        system: '你是许知言的深层公理溯源助手。区分「对方相比原约定多得到了什么」与「给予者是否暗中记成欠债」。只输出合法 JSON。不要使用禁用词。',
        prompt: buildTracePrompt(job, b, refs1, 1, ''),
        effort: 'low',
        maxTokens: 1800,
        llmConfig
      });
      applyTraceResult(b, t1);

      const deeperQuery = asText(t1?.deeperQuery ?? t1?.deeper_query ?? '', '');
      if (deeperQuery) {
        try {
          const deeper = searchPublicKnowledge(deeperQuery, isDeep ? 4 : 2);
          const deeperCandidates = [
            ...((Array.isArray(deeper?.claims) ? deeper.claims : []).map(c => ({
              id: c?.id || c?.key || '',
              title: c?.label || c?.title || '',
              statement: c?.statement || c?.claim || c?.text || ''
            }))),
            ...((Array.isArray(deeper?.nodes) ? deeper.nodes : []).map(n => ({
              id: n?.id || '',
              title: n?.title || '',
              statement: n?.claim || n?.statement || ''
            })))
          ];
          for (const a of deeperCandidates) {
            if (a.id && !b.axioms.some(x => x.id === a.id)) {
              b.axioms.push({
                id: sanitizeOut(a.id),
                title: sanitizeOut(a.title || a.id),
                statement: sanitizeOut(a.statement || '')
              });
            }
            if (b.axioms.length >= 8) break;
          }
        } catch {}
      }

      const prevText = `surface=${b.surface || '待确认'}；midLayerPattern=${b.midLayerPattern || '待确认'}；rootAxiom=${b.rootAxiom || '待确认'}；herNeed=${b.herNeed || '待确认'}；hisBoundary=${b.hisBoundary || '待确认'}；keyQuestion=${b.keyQuestion || '待确认'}`;
      const refs2 = buildTraceRefsText(b, realGraph);
      const t2 = await safeCallJson(job, {
        system: '你是许知言的深层公理溯源助手。第二轮只做修正与深化，严格依据事实，不确定处标注待确认。只输出合法 JSON。不要使用禁用词。',
        prompt: buildTracePrompt(job, b, refs2, 2, prevText),
        effort: 'low',
        maxTokens: 1800,
        llmConfig
      });
      applyTraceResult(b, t2);
      finalizeBreach(b);

      emitJob(job.id, 'breach', { breach: b, index: i, total: job.breaches.length });
      updateStage(job, 'trace', 'running', `已完成 ${i + 1}/${job.breaches.length}「${b.title}」两轮溯源`, pctBase);
    }

    for (const b of job.breaches) {
      if (!Array.isArray(b.crossLinks) || !b.crossLinks.length) {
        b.crossLinks = job.breaches
          .filter(x => x.id !== b.id)
          .slice(0, 2)
          .map(x => `可能关联破口：${x.title}（待确认）`);
      }
    }

    job.graphTrace = {
      seedNodes: Array.from(allSeeds),
      highlightNodeIds: Array.from(allHighlightNodes).slice(0, 140),
      edgePairs: allEdges.slice(0, 180),
      domains: uniqueStrings(job.breaches.map(b => b.domain), 10)
    };
    updateStage(job, 'trace', 'done', `全部 ${job.breaches.length} 个破口已完成两轮依据核对`, 64);

    // Stage 3: model
    updateStage(job, 'model', 'running', '正在综合生成双面投入账本、6 环恶性闭环与两面镜子…', 68);
    const s3 = await safeCallJson(job, {
      system: '你是许知言脉络综合专家。把多个破口整合成账本、闭环与镜子，温和直击本质，不编造事实。只输出合法 JSON。不要使用禁用词。',
      prompt: buildModelPrompt(job),
      effort: isDeep ? 'medium' : 'low',
      maxTokens: 2600,
      llmConfig
    });
    applyModel(job, s3);
    updateStage(job, 'model', 'done', '双面投入账本、6 环恶性闭环与两面镜子已生成', 76);

    // Stage 4: strategy
    updateStage(job, 'strategy', 'running', '正在生成直答、双路径剧本、边界话术与 4 项当下锚点…', 79);
    const s4 = await safeCallJson(job, {
      system: '你是许知言的策略与边界话术助手。给出清醒、温和、具体、可执行的双路径建议。只输出合法 JSON。不要使用禁用词。',
      prompt: buildStrategyPrompt(job),
      effort: isDeep ? 'medium' : 'low',
      maxTokens: 3000,
      llmConfig
    });
    applyStrategy(job, s4);
    updateStage(job, 'strategy', 'done', '直答、双路径剧本、边界话术与 4 项当下锚点已生成', 88);

    // Stage 5: critic
    updateStage(job, 'critic', 'running', '正在独立自审质检，检查臆测断言、敏感词、安全提醒与未知项…', 90);
    const s5 = await safeCallJson(job, {
      system: '你是独立质检员。只做审查与修正建议，不替当事人下结论。只输出合法 JSON。',
      prompt: buildCriticPrompt(job),
      effort: 'low',
      maxTokens: 1800,
      llmConfig
    });
    applyCritic(job, s5);
    applyEthicalEscalation(job);
    filterHighRisk(job);
    updateStage(job, 'critic', 'done', `独立自审完成，记录 ${job.criticNotes.length} 条质检备注`, 94);

    // Stage 6: deliver
    updateStage(job, 'deliver', 'running', '正在组装 Markdown 报告、视觉故事板与 AI 交接包…', 96);
    throwIfJobAborted(jobId);

    job.markdownReport = sanitizeOut(buildMarkdownReport(job));
    job.storyDeck = sanitizeDeep(buildStoryDeck(job));

    let visualHtml = null;
    try {
      const rendered = renderVisualReportHtml(job.storyDeck, job.markdownReport || '', {
        brand: '许知言',
        title: job.title || job.storyDeck?.title || '关系脉络分析',
        storageKey: 'xzy:read:'+job.id+':'+job.revision,
        aiHandoffPrompt: job.storyDeck?.aiHandoffPrompt || ''
      });
      throwIfJobAborted(jobId);
      if (typeof rendered === 'string' && rendered.trim()) {
        visualHtml = rendered;
      } else {
        throw new Error('renderVisualReportHtml 未返回有效 HTML 字符串');
      }
    } catch (err) {
      const msg = `视觉报告渲染失败，已降级为 null：${sanitizeOut(err?.message || String(err))}`;
      pushWarning(job, msg);
      console.warn('[analyzer] ' + msg);
      visualHtml = null;
    }

    job.hasVisualHtml = Boolean(visualHtml);
    job.quality = job.warnings.length ? 'limited' : 'complete';
    job.safeProjection = true;
    job.visualHtml = visualHtml; // 内存态保留；saveJob 会将其从 JSON 中剥离并单独写入 .html
    job.aiHandoffJson = buildAiHandoff(job, job.storyDeck);
    job.markdownReport = sanitizeOut(job.markdownReport);
    job.storyDeck = sanitizeDeep(job.storyDeck);
    job.aiHandoffJson = sanitizeDeep(job.aiHandoffJson);

    throwIfJobAborted(jobId);
    job.status = 'completed';
    updateStage(
      job,
      'deliver',
      'done',
      `6 阶段分析完成：${job.breaches.length} 个破口、${job.timeline.length} 节点时间轴、${job.quoteCards.length} 张原话卡`,
      100
    );
    emitJob(job.id, 'done', {
      id: job.id,
      status: job.status,
      progress: 100,
      title: job.title,
      breachCount: job.breaches.length,
      hasVisualHtml: job.hasVisualHtml, quality:job.quality, warnings:job.warnings, revision:job.revision
    });
  } catch (err) {
    let ended = null;
    try {
      ended = writeTransaction(() => {
        if (!job || !currentAttempt(job)) return null;
        const latest = readRecord(jobId);
        const failure = isAbortError(err) || controller.signal.aborted ? 'cancelled' : 'failed';
        latest.status = failure;
        latest.quality = 'unavailable';
        latest.execution = null;
        latest.error = failure === 'failed' ? (err?.publicMessage || '本次分析未能完成，请稍后重试') : null;
        if (failure === 'cancelled') latest.cancelledAt=new Date().toISOString();
        const active = latest.stages?.find(s=>s.status==='running') || latest.stages?.find(s=>s.status==='pending');
        if (active) {active.status=failure;active.note=latest.error || '任务已取消';}
        if (job?.warnings?.length) latest.warnings=job.warnings;
        persist(latest);
        return latest;
      });
    } catch (saveError) {
      auditFailure('report.state_write_failed', saveError);
      emitJob(jobId, 'error', {id:jobId,status:'failed',error:'未能保存进度，请检查可用空间后重试'});
      return;
    }
    if (ended) {
      if (ended.status==='failed') auditFailure('report.failed',err);
      emitJob(jobId, ended.status==='failed'?'error':'cancelled',reportSummary(ended));
    }
  } finally {
    clearInterval(watch);
    localAttempts.delete(runId);
    jobAbortControllers.delete(jobId);
    runningJobs.delete(jobId);
    const latest = scheduled.get(jobId);
    if (latest?.id === runId) scheduled.delete(jobId);
    else if (latest) scheduleRun(jobId);
  }
}

function scheduleRun(jobId) {
  setImmediate(()=>{
    const next=scheduled.get(jobId);
    if (!next || runningJobs.has(jobId)) return;
    runPipeline(jobId, next.id, next.config).catch(err=>{
      auditFailure('report.worker',err);
      emitJob(jobId,'error',{id:jobId,status:'failed',error:'暂时无法处理此报告'});
    });
  });
}

function activate(job, config) {
  localAttempts.delete(scheduled.get(job.id)?.id);
  localAttempts.add(job.execution.id);
  scheduled.set(job.id,{id:job.execution.id,config});
  jobAbortControllers.get(job.id)?.abort(createAbortError('已有更新的补充'));
  scheduleRun(job.id);
}

function beginAttempt(job) {
  job.execution={id:crypto.randomUUID(),pid:process.pid,startedAt:new Date().toISOString()};
  job.quality='pending';
  job.visualDigest=null;
  job.safeProjection=false;
  job.status='queued';
  applyEthicalEscalation(job);
}


function resetAnalysisForRerun(job) {
  job.facts = [];
  job.agreements = [];
  job.unknowns = [];
  job.timeline = [];
  job.quoteCards = [];
  job.coreBreach = null;
  job.breaches = [];
  job.summary = '';
  job.sharedRoots = [];
  job.timelineChain = [];
  job.actionBoundaries = [];
  job.ledger = null;
  job.cycle = [];
  job.mirrors = [];
  job.directVerdict = '';
  job.paths = { stay: null, leave: null };
  job.scripts = [];
  job.anchors = [];
  job.closing = '';
  job.criticNotes = [];
  job.safetyNotice = '';
  job.riskLevel = '';
  job.warnings = [];
  job.graphTrace = { seedNodes: [], highlightNodeIds: [], edgePairs: [], domains: [] };
  job.markdownReport = '';
  job.storyDeck = null;
  job.aiHandoffJson = null;
  job.hasVisualHtml = false;
  job.visualHtml = null;
  job.status = 'queued';
  job.progress = 0;
  job.error = null;
  job.interruptedAt = null;
  job.interruptionReason = null;
  job.cancelledAt = null;
  job.stages = makeInitialStages();
}

const MAX_CONTEXT_LENGTH = 80000;

function getMaxActiveJobsPerOwner() {
  const n = Number(process.env.XZY_MAX_ACTIVE_JOBS_PER_OWNER || 3);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 3;
}

function requireCapacity(ownerId, skipId = null) {
  const limit=getMaxActiveJobsPerOwner();
  let n=0;
  const dir=getReportsDir();
  if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) {
    if (!isRegularJsonFile(dir,name) || name===skipId+'.json') continue;
    let item;
    try { item=readRecord(name.slice(0,-5)); }
    catch { continue; }
    if (item && item.ownerId===ownerId && ACTIVE.has(item.status)) {
      if(isOrphan(item))interruptOrphan(item);
      else n++;
    }
  }
  if (n >= limit) throw problem('已有分析进行中，请等它完成再提交',429,-32029);
}

function configFor(input) {
  try { return normalizeLlmConfig(input,true); }
  catch { throw problem('请检查接口设置',400,-32602); }
}

const BREAKDOWN_SYSTEM='你是许知言关系分析引擎。严格基于用户提供的材料工作，禁止脑补未发生的剧情，禁止使用禁用词。只输出合法 JSON 对象。';
function checkLength(job, cfg) {
  if (job.context.length > MAX_CONTEXT_LENGTH ||
      (cfg.provider !== 'custom' && Array.from(BREAKDOWN_SYSTEM+'\n\n'+buildBreakdownPrompt(job,job.depth==='deep')).length>20000)) {
    throw problem('本次材料过长，请分段或精简后再提交',400,-32602);
  }
}
function expectVersion(job, expected) {
  if (expected !== undefined && expected !== job.revision) throw problem('报告已更新，请刷新后重试');
}

function owned(id, ownerId) {
  const result=readRecord(safeReportId(id));
  if (!result) throw createNotFoundError();
  return requireReportOwner(result,ownerId);
}

function removeFile(file) {
  try { fs.rmSync(file,{force:true}); return true; }
  catch (err) { auditFailure('report.cleanup',err); return false; }
}

export function createReportJob({context,focusQuestions=[],depth='deep',analysisMode='relationship',llmConfig=null,ownerId='local',operationId}={}) {
  const cleanContext = String(context||'').trim();
  const safeOwner=String(ownerId||'local');
  if (!cleanContext || !REPORT_ID_RE.test(safeOwner)) throw problem('请填写有效的报告信息',400,-32602);
  if (!['quick','deep'].includes(depth) || !ANALYSIS_MODE_SET.has(analysisMode)) throw problem('请选择有效的分析方式',400,-32602);
  const cfg=configFor(llmConfig);
  const op=operationKey(operationId);
  const questions=normalizeQuestionList(focusQuestions);
  const id=op?'r_'+fingerprint([safeOwner,op]).slice(0,48):'r_'+crypto.randomUUID();
  const digest=fingerprint([cleanContext,questions,depth,analysisMode]);
  const now = new Date().toISOString();
  const job = {
    id, ownerId:safeOwner, createFingerprint:digest, operations:[], revision:0,
    title:sanitizeOut(cleanContext.slice(0,18).replace(/\s+/g,' '))+'…',
    context:cleanContext,depth,analysisMode,focusQuestions:questions,revisions:[],logs:[],createdAt:now
  };
  resetAnalysisForRerun(job);
  checkLength(job,cfg);
  const replay=writeTransaction(()=>{
    if (hasMarker(id)) throw problem('此报告已删除',410,-32004);
    const existing=readRecord(id);
    if (existing) {
      if (!op || existing.ownerId!==safeOwner || existing.createFingerprint!==digest) throw problem('操作内容已变化，请重新提交');
      return existing;
    }
    requireCapacity(safeOwner);
    beginAttempt(job);
    persist(job);
    return null;
  });
  if (replay) return hideInternal(replay);
  activate(job,cfg);
  return hideInternal(job);
}

export function appendReportContext(jobId, ownerId, extraContext, focusQuestions=[], llmConfig=null, opts={}) {
  if (!Array.isArray(focusQuestions) && focusQuestions && typeof focusQuestions==='object') {
    const obj=focusQuestions;
    llmConfig=obj.llmConfig ?? (obj.provider || obj.endpoint ? obj : llmConfig);
    focusQuestions=obj.focusQuestions ?? obj.questions ?? [];
  }
  const extra=String(extraContext||'').trim();
  if (!extra) throw problem('请填写补充内容',400,-32602);
  const addedQuestions=normalizeQuestionList(focusQuestions);
  const key=operationKey(opts.operationId);
  const digest=fingerprint(['append',extra,addedQuestions,opts.expectedRevision]);
  const config=llmConfig!=null?configFor(llmConfig):(scheduled.get(jobId)?.config||configFor(null));
  let replay=false;
  const job=writeTransaction(()=>{
    const record=owned(jobId,ownerId);
    record.operations ||= [];
    if (checkOperation(record.operations,key,digest)) {replay=true;return record;}
    expectVersion(record,opts.expectedRevision);
    requireCapacity(record.ownerId,jobId);
    const ts=new Date().toISOString();
    record.context += '\n\n【补充事实 · '+ts+'】\n'+extra;
    record.revision++;
    record.revisions.push({revision:record.revision,at:ts,addedContext:extra,focusQuestions:addedQuestions,contextLength:record.context.length});
    record.focusQuestions=uniqueStrings([...record.focusQuestions,...addedQuestions],60);
    checkLength(record,config);
    resetAnalysisForRerun(record);
    record.logs=[{time:ts,stage:'append',text:'补充内容已保存，正在重新分析'}];
    if (key) record.operations.push({key,digest,revision:record.revision});
    beginAttempt(record);
    // Revision, input, receipt and new worker fence are one atomic write.
    persist(record);
    removeFile(visualReportFile(jobId,false));
    return record;
  });
  if (!replay) {
    activate(job,config);
    emitJob(job.id,'progress',{...reportSummary(job),stages:job.stages,log:'补充已保存'});
  }
  return hideInternal(job);
}

export function cancelReportJob(jobId, ownerId, opts={}) {
  const key=operationKey(opts.operationId);
  const digest=fingerprint(['cancel',opts.expectedRevision]);
  let changed=false;
  const job=writeTransaction(()=>{
    const record=owned(jobId,ownerId);
    record.operations ||= [];
    if (checkOperation(record.operations,key,digest)) return record;
    expectVersion(record,opts.expectedRevision);
    if (key) record.operations.push({key,digest,revision:record.revision});
    if (TERMINAL.has(record.status)) {
      if (key) persist(record);
      return record;
    }
    record.status='cancelled';
    record.cancelledAt=new Date().toISOString();
    record.error=null;
    record.execution=null;
    record.quality='unavailable';
    const active=record.stages?.find(s=>s.status==='running')||record.stages?.find(s=>s.status==='pending');
    if(active){active.status='cancelled';active.note='任务已取消';}
    persist(record);
    changed=true;
    return record;
  });
  if (changed) {
    localAttempts.delete(scheduled.get(job.id)?.id);
    scheduled.delete(job.id);
    jobAbortControllers.get(job.id)?.abort(createAbortError('任务已取消'));
    emitJob(job.id,'cancelled',{...reportSummary(job),stages:job.stages});
  }
  return hideInternal(job);
}

function eraseCopies(id) {
  const json=removeFile(reportFile(id,false));
  const html=removeFile(visualReportFile(id,false));
  return json&&html;
}

export function deleteReportJob(jobId,ownerId,opts={}) {
  const id=safeReportId(jobId);
  const cleaned=writeTransaction(()=>{
    const marker=markerPath(id);
    if (!hasMarker(id)) {
      const record=owned(id,ownerId);
      expectVersion(record,opts.expectedRevision);
      atomicFile(marker,JSON.stringify({owner:fingerprint(ownerId),at:new Date().toISOString()}));
    } else if (JSON.parse(fs.readFileSync(marker,'utf8')).owner!==fingerprint(ownerId)) {
      throw createNotFoundError();
    }
    return eraseCopies(id);
  });
  localAttempts.delete(scheduled.get(id)?.id);
  scheduled.delete(id);
  jobAbortControllers.get(id)?.abort(createAbortError('报告已删除'));
  emitJob(id,'cancelled',{id,status:'deleted'});
  if (!cleaned) throw problem('已停止访问，文件清理未完成，请重试',503,-32010);
  return {ok:true,deleted:id};
}

export function recoverInterruptedJobs() {
  if (!fs.existsSync(getReportsDir())) return [];
  const results=[];
  writeTransaction(()=>{
    const markers=path.join(getDataRoot(),'.deleted');
    if(fs.existsSync(markers)) for (const name of fs.readdirSync(markers)){
      if (!isRegularJsonFile(markers,name))continue;
      const id=name.slice(0,-5);
      if (fs.existsSync(reportFile(id,false))||fs.existsSync(visualReportFile(id,false))) eraseCopies(id);
    }
    const dir=getReportsDir();
    for(const name of fs.readdirSync(dir)) {
      if (!isRegularJsonFile(dir,name)) continue;
      try {
        const record=readRecord(name.slice(0,-5));
        if (!isOrphan(record)) continue;
        interruptOrphan(record);
        results.push({id:record.id,title:record.title,status:record.status});
      } catch (err) { auditFailure('report.recovery',err); }
    }
  });
  return results;
}

