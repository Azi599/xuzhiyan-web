// 许知言后台长任务：多阶段迭代关系破口与公理溯源分析器
// 仅从环境变量读取大模型接口与密钥，绝不明文落盘或打印。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKnowledgeIndex } from './kb_index.mjs';
import { normalizeLlmConfig, callOfficialTerminal, callCustomLlm } from './llm_client.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');
const REPORTS_DIR = path.join(WEB_ROOT, 'data', 'reports');
fs.mkdirSync(REPORTS_DIR, { recursive: true });

const ADVISOR_URL = (process.env.XZY_ADVISOR_URL || `http://127.0.0.1:${process.env.XZY_ADVISOR_PORT || 18791}`).replace(/\/+$/, '');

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

async function searchRealGraph(query, topK = 6) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12000);
    const res = await fetch(`${ADVISOR_URL}/search-graph`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, topK }),
      signal: ctrl.signal
    });
    clearTimeout(t);
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}

const listeners = new Map(); // jobId -> Set<fn>
const runningJobs = new Set();
const jobLlmConfigs = new Map(); // jobId -> 规范化内存态 LLM 配置（任务结束立即清除，绝不写入磁盘报告）

function reportFile(id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error('Invalid report ID');
  const dataRoot = process.env.XZY_DATA_ROOT ? path.resolve(process.env.XZY_DATA_ROOT) : path.join(WEB_ROOT, 'data');
  const dir = path.join(dataRoot, 'reports');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${safe}.json`);
}

function getReportsDir() {
  const dataRoot = process.env.XZY_DATA_ROOT ? path.resolve(process.env.XZY_DATA_ROOT) : path.join(WEB_ROOT, 'data');
  return path.join(dataRoot, 'reports');
}

export function requireReportOwner(job, ownerId) {
  const expected = String(ownerId || '').trim();
  const actual = String(job?.ownerId || 'local').trim();
  if (!job || !expected || actual !== expected) {
    const err = new Error('无权访问该分析报告');
    err.code = -32003;
    err.httpStatus = 403;
    throw err;
  }
  return job;
}

function saveJob(job) {
  job.updatedAt = new Date().toISOString();
  const fp = reportFile(job.id);
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(job, null, 2), 'utf8');
  fs.renameSync(tmp, fp);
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

export function loadJob(jobId) {
  try {
    const fp = reportFile(jobId);
    if (!fs.existsSync(fp)) return null;
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return null;
  }
}

export function listJobs(ownerId = null) {
  const dir = getReportsDir();
  if (!fs.existsSync(dir)) return [];
  const items = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const job = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      const jobOwner = String(job.ownerId || 'local');
      if (ownerId && jobOwner !== String(ownerId)) continue;
      items.push({
        id: job.id,
        title: job.title || '关系脉络分析',
        status: job.status,
        depth: job.depth,
        progress: job.progress || 0,
        breachCount: Array.isArray(job.breaches) ? job.breaches.length : 0,
        summary: job.summary || '',
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        error: job.error || null
      });
    } catch {}
  }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return items;
}

function sanitizeOut(s) {
  return String(s || '').replace(/纺锤|spindle/gi, '知识星图');
}

function extractJson(text) {
  const s = String(text || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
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
  return null;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function callAstra(systemPrompt, userPrompt, opts = {}) {
  const cfg = opts.llmConfig || normalizeLlmConfig(null, true);
  if (cfg.provider === 'custom') {
    const useCfg = { ...cfg };
    if (!useCfg.apiKey) useCfg.apiKey = resolveApiKey();
    if (!useCfg.endpoint) useCfg.endpoint = resolveLlmEndpoint();
    if (!useCfg.reasoningEffort && opts.effort) useCfg.reasoningEffort = opts.effort;
    return await callCustomLlm(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      useCfg,
      { timeoutMs: opts.timeoutMs || 180000, defaultMaxTokens: opts.maxTokens || 4096 }
    );
  }

  // 默认走许知言官方服务器桌面接口（相邻阶段温和节流）
  const res = await callOfficialTerminal({
    query: `${systemPrompt}\n\n${userPrompt}`,
    history: [],
    sessionSummary: '',
    timeoutMs: opts.timeoutMs || 105000
  });
  const reply = String(res?.reply || '').trim();
  if (!reply) throw new Error('许知言官方服务未返回有效内容');
  return reply;
}

function makeInitialStages() {
  return [
    { key: 'breakdown', label: '事实与破口拆解', status: 'pending', note: '等待开始' },
    { key: 'trace', label: '迭代公理库溯源', status: 'pending', note: '等待开始' },
    { key: 'synthesize', label: '长期隐患脉络织网', status: 'pending', note: '等待开始' },
    { key: 'report', label: '报告与交接包成稿', status: 'pending', note: '等待开始' }
  ];
}

function updateStage(job, key, status, note, progress) {
  const st = job.stages.find(s => s.key === key);
  if (st) {
    st.status = status;
    if (note) st.note = sanitizeOut(note);
  }
  if (typeof progress === 'number') job.progress = Math.max(0, Math.min(100, Math.round(progress)));
  job.logs = job.logs || [];
  if (note) {
    job.logs.push({ time: new Date().toISOString(), stage: key, text: sanitizeOut(note) });
    if (job.logs.length > 80) job.logs = job.logs.slice(-80);
  }
  saveJob(job);
  emitJob(job.id, 'progress', {
    id: job.id,
    status: job.status,
    progress: job.progress,
    stages: job.stages,
    log: note ? sanitizeOut(note) : '',
    breachCount: job.breaches.length
  });
}

async function runPipeline(jobId) {
  if (runningJobs.has(jobId)) return;
  runningJobs.add(jobId);
  const job = loadJob(jobId);
  if (!job) {
    runningJobs.delete(jobId);
    return;
  }

  try {
    job.status = 'running';
    saveJob(job);
    const kb = await getKnowledgeIndex();
    const isDeep = job.depth === 'deep';
    const llmConfig = jobLlmConfigs.get(jobId) || normalizeLlmConfig(null, true);
    const throttleOfficial = async () => {
      if (llmConfig.provider === 'official') await sleep(1500);
    };

    // Stage 1: 客观事实与关系破口拆解
    updateStage(job, 'breakdown', 'running', '正在分离客观事实、原约定与情绪，识别关系破口…', 10);
    const s1Raw = await callAstra(
      '你是许知言关系分析引擎。严格基于用户提供的客观材料工作，禁止脑补未发生的剧情，禁止使用「纺锤」或「SPINDLE」字样。只输出合法 JSON 对象。',
      `请把下面的关系上下文拆解为清晰的客观事实与具体关系破口。注意：一个明显的破口往往不是一时的偶然，而是长期积累隐患的显露。\n\n【上下文】\n${job.context}\n\n【重点问题】\n${(job.focusQuestions || []).join('\n') || '请全面排查关系中积累的破口与隐患'}\n\n请严格返回如下 JSON：\n{\n  "title": "简短标题(<=18字)",\n  "facts": ["已陈述的客观事实"],\n  "agreements": ["原有约定或隐含期待"],\n  "breaches": [\n    {\n      "id": "B1",\n      "title": "破口名称(<=16字)",\n      "domain": "与自己|与亲族|与友人|与合作者|与社会|与自然|与其它",\n      "symptom": "表面看到的现象",\n      "searchQuery": "用于检索公理库的短主题词(<=20字)",\n      "followUpHint": "长期可能积累的隐患方向"\n    }\n  ]\n}\n${isDeep ? '请识别 4 到 6 个核心破口。' : '请聚焦识别 2 到 3 个最核心的破口。'}`,
      { effort: isDeep ? 'medium' : 'low', maxTokens: 3200, llmConfig }
    );
    const s1 = extractJson(s1Raw) || {};
    job.title = sanitizeOut(s1.title || job.context.slice(0, 16) || '关系脉络分析');
    job.facts = Array.isArray(s1.facts) ? s1.facts.map(sanitizeOut) : [];
    job.agreements = Array.isArray(s1.agreements) ? s1.agreements.map(sanitizeOut) : [];
    const rawBreaches = Array.isArray(s1.breaches) && s1.breaches.length
      ? s1.breaches.slice(0, isDeep ? 6 : 3)
      : [{
          id: 'B1',
          title: '期待与界限错位',
          domain: '与亲族',
          symptom: job.context.slice(0, 80),
          searchQuery: job.context.slice(0, 24),
          followUpHint: '长期未明说的期待可能被默许为欠款或义务'
        }];

    job.breaches = rawBreaches.map((b, i) => ({
      id: sanitizeOut(b.id || `B${i + 1}`),
      title: sanitizeOut(b.title || `破口 ${i + 1}`),
      domain: sanitizeOut(b.domain || '与自己'),
      symptom: sanitizeOut(b.symptom || ''),
      searchQuery: sanitizeOut(b.searchQuery || b.title || ''),
      followUpHint: sanitizeOut(b.followUpHint || ''),
      seedNodes: [],
      axioms: [],
      tracedEdgePairs: [],
      rootCause: '',
      longTermPattern: '',
      turningQuestion: ''
    }));
    updateStage(job, 'breakdown', 'done', `已拆解出 ${job.breaches.length} 个核心关系破口，开始逐个溯源公理库`, 28);

    // Stage 2: 迭代公理库溯源 + 全图多跳追踪
    updateStage(job, 'trace', 'running', '正在逐一追溯深层原因…', 34);
    const allSeeds = new Set();
    const allHighlightNodes = new Set(['W']);
    const allEdges = [];

    for (let i = 0; i < job.breaches.length; i++) {
      const b = job.breaches[i];
      const pctBase = 34 + Math.round(((i + 0.5) / job.breaches.length) * 34);
      const searchQ = `${b.searchQuery} ${b.followUpHint} ${b.title}`;
      const [hits, realGraph] = await Promise.all([
        Promise.resolve(kb.searchPublicKnowledge(searchQ, isDeep ? 6 : 4)),
        searchRealGraph(searchQ, isDeep ? 6 : 4)
      ]);
      const realSeeds = Array.isArray(realGraph?.seeds) ? realGraph.seeds : [];
      const seedIds = Array.from(new Set([...realSeeds, ...hits.nodes.map(n => n.id)])).slice(0, 6);
      if (!seedIds.length) seedIds.push('W');
      const traced = kb.traceCausalPaths(seedIds, isDeep ? 3 : 2, isDeep ? 48 : 30);

      b.seedNodes = traced.seedIds;
      b.usedWasm = traced.usedWasm;
      b.vectorMode = realGraph?.vectorMode || 'lexical';
      b.matchedArticle = realGraph?.title || null;
      const realClaims = Array.isArray(realGraph?.caritasClaims) ? realGraph.caritasClaims : [];
      b.axioms = [
        ...realClaims.slice(0, 3).map(c => ({ id: c.id, title: c.title, statement: c.statement })),
        ...hits.claims.slice(0, 2).map(c => ({ id: c.id, title: c.label, statement: c.statement })),
        ...hits.nodes.slice(0, 3).map(n => ({ id: n.id, title: n.title, statement: n.claim }))
      ].filter((item, idx, arr) => arr.findIndex(x => x.id === item.id) === idx).slice(0, 6);
      b.tracedEdgePairs = traced.edgePairs.slice(0, 40);

      for (const id of traced.seedIds) allSeeds.add(id);
      for (const tn of traced.nodes.slice(0, 26)) allHighlightNodes.add(tn.id);
      for (const pair of traced.edgePairs.slice(0, 28)) allEdges.push(pair);

      const realPlanBlock = Array.isArray(realGraph?.plan) && realGraph.plan.length
        ? `\n\n【真实后端图谱与 BGE 语义研读材料】\n${realGraph.plan.slice(0, 5).map(s => `- ${sanitizeOut(s)}`).join('\n')}`
        : '';
      const refsText = b.axioms.map((a, idx) => `${idx + 1}. [${a.id}] ${a.title}：${a.statement}`).join('\n') + realPlanBlock;
      const rounds = isDeep ? 2 : 1;
      let prevAnalysis = '';
      for (let r = 0; r < rounds; r++) {
        const prompt = r === 0
          ? `围绕关系破口「${b.title}」（领域：${b.domain}，现象：${b.symptom}），结合以下公理库与公开命题依据，剖析它背后的深层原因与长期隐患。严格依据事实，不要臆测。\n\n【客观上下文】\n${job.context}\n\n【命中公开依据】\n${refsText || '基础起点 W（选择去爱）'}\n\n返回 JSON：\n{\n  "rootCause": "这个破口触及的核心判断偏差(<=120字)",\n  "longTermPattern": "它可能是如何长期积累成隐患的(<=140字)",\n  "turningQuestion": "若要厘清此事，最需要确认的1个关键问题(<=60字)",\n  "deeperQuery": "如需再往公理底层深挖，应检索的短词(<=16字)"\n}`
          : `继续对破口「${b.title}」做第二轮底层追因。上一轮判断：${prevAnalysis}\n新增检索依据：\n${refsText}\n请修正或深化 rootCause、longTermPattern 和 turningQuestion，严格返回相同结构的 JSON。`;

        await throttleOfficial();
        const tRaw = await callAstra(
          '你是许知言的深层因果剖析助手。区分「对方相比原约定多得到了什么」与「给予者是否暗中记成欠债」。只输出合法 JSON。禁提「纺锤」「SPINDLE」。',
          prompt,
          { effort: 'low', maxTokens: 1600, llmConfig }
        );
        const tj = extractJson(tRaw) || {};
        b.rootCause = sanitizeOut(tj.rootCause || b.rootCause);
        b.longTermPattern = sanitizeOut(tj.longTermPattern || b.longTermPattern);
        b.turningQuestion = sanitizeOut(tj.turningQuestion || b.turningQuestion);
        prevAnalysis = `${b.rootCause} / ${b.longTermPattern}`;

        if (r === 0 && isDeep && tj.deeperQuery) {
          const deeper = kb.searchPublicKnowledge(tj.deeperQuery, 3);
          for (const dn of deeper.nodes) {
            if (!b.axioms.some(x => x.id === dn.id)) {
              b.axioms.push({ id: dn.id, title: dn.title, statement: dn.claim });
            }
          }
        }
      }

      emitJob(job.id, 'breach', { breach: b, index: i, total: job.breaches.length });
      updateStage(
        job,
        'trace',
        'running',
        `已完成 ${i + 1}/${job.breaches.length}「${b.title}」`,
        pctBase
      );
    }
    updateStage(job, 'trace', 'done', `全部 ${job.breaches.length} 个破口已完成公理库与全图因果链溯源`, 70);

    // Stage 3: 多破口脉络归并
    updateStage(job, 'synthesize', 'running', '正在归并跨破口的共同根因与长期演化脉络…', 76);
    const breachDigest = job.breaches.map(b =>
      `- ${b.id} ${b.title}（${b.domain}）：现象=${b.symptom}；根因=${b.rootCause}；隐患=${b.longTermPattern}；关键追问=${b.turningQuestion}；依据=${b.axioms.map(a => a.title).join(' / ')}`
    ).join('\n');

    await throttleOfficial();
    const s3Raw = await callAstra(
      '你是许知言脉络综合专家。把多个看似分散的关系破口串联成一条清晰、温和、直击本质的演化脉络。只输出合法 JSON。禁提「纺锤」「SPINDLE」。',
      `根据以下已溯源的多个破口，归纳出共同根因与关系脉络：\n${breachDigest}\n\n返回 JSON：\n{\n  "summary": "一段话讲清核心脉络(<=140字)",\n  "sharedRoots": ["跨破口共有的深层隐患或混淆"],\n  "timelineChain": ["从早期微小妥协/未说清约定 → 中期累积 → 当下显性破口 的清晰脉络步骤"],\n  "actionBoundaries": ["当下即可落地的 3-4 条小步边界与沟通原则"]\n}`,
      { effort: isDeep ? 'medium' : 'low', maxTokens: 2000, llmConfig }
    );
    const s3 = extractJson(s3Raw) || {};
    job.summary = sanitizeOut(s3.summary || '已完成多破口关联脉络梳理。');
    job.sharedRoots = Array.isArray(s3.sharedRoots) ? s3.sharedRoots.map(sanitizeOut) : [];
    job.timelineChain = Array.isArray(s3.timelineChain) ? s3.timelineChain.map(sanitizeOut) : [];
    job.actionBoundaries = Array.isArray(s3.actionBoundaries) ? s3.actionBoundaries.map(sanitizeOut) : [];
    job.graphTrace = {
      seedNodes: Array.from(allSeeds),
      highlightNodeIds: Array.from(allHighlightNodes).slice(0, 140),
      edgePairs: allEdges.slice(0, 180),
      domains: Array.from(new Set(job.breaches.map(b => b.domain).filter(Boolean)))
    };
    updateStage(job, 'synthesize', 'done', '长期隐患因果脉络织网完成', 85);

    // Stage 4: 报告与 AI 交接包成稿
    updateStage(job, 'report', 'running', '正在撰写面向用户的深度解读报告与 AI 接续包…', 90);
    await throttleOfficial();
    const mdRaw = await callAstra(
      '你是许知言。用清晰、真诚、温和且不灌鸡汤的大白话写一份关系解读分析报告（Markdown 格式）。严禁使用「纺锤」「SPINDLE」，严禁使用空洞的 AI 套话。结构清晰：一、整体脉络；二、逐个破口与长期隐患；三、把这些现象连起来的共同根因；四、接下来能做的小步与需要确认的问题。',
      `标题：${job.title}\n\n整体摘要：${job.summary}\n\n客观事实：\n${job.facts.map(f => `- ${f}`).join('\n') || '- 见原始上下文'}\n\n破口溯源：\n${breachDigest}\n\n脉络演化：\n${job.timelineChain.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n共同根因：\n${job.sharedRoots.map(r => `- ${r}`).join('\n')}\n\n可落地边界：\n${job.actionBoundaries.map(a => `- ${a}`).join('\n')}\n\n请写出完整、连贯、读起来像真人清醒剖析的 Markdown 报告。`,
      { effort: isDeep ? 'medium' : 'low', maxTokens: 4096, llmConfig }
    );
    job.markdownReport = sanitizeOut(mdRaw);
    job.aiHandoffJson = {
      protocol: 'xuzhiyan-relation-report/v1',
      jobId: job.id,
      title: job.title,
      depth: job.depth,
      summary: job.summary,
      sharedRoots: job.sharedRoots,
      timelineChain: job.timelineChain,
      actionBoundaries: job.actionBoundaries,
      breaches: job.breaches.map(b => ({
        id: b.id,
        title: b.title,
        domain: b.domain,
        symptom: b.symptom,
        rootCause: b.rootCause,
        longTermPattern: b.longTermPattern,
        turningQuestion: b.turningQuestion,
        axioms: b.axioms.map(a => ({ id: a.id, title: a.title }))
      })),
      graphTrace: {
        seedNodes: job.graphTrace.seedNodes,
        domains: job.graphTrace.domains
      },
      guidanceForHostAI: '请把这份报告当作基于公开公理库生成的脉络参考：先用温和自然的口吻回应用户最在意的处境，再按时间脉络逐条澄清哪些是事实、哪些是长期积累的隐患，每次只抛出 1 个最关键的确认问题，不要替用户擅自下定论。'
    };
    job.status = 'completed';
    updateStage(job, 'report', 'done', '分析报告与 AI 交接包已生成完成', 100);
    emitJob(job.id, 'done', { id: job.id, status: job.status, progress: 100, title: job.title });
  } catch (err) {
    job.status = 'failed';
    job.error = sanitizeOut(err?.message || String(err));
    const active = job.stages.find(s => s.status === 'running');
    if (active) {
      active.status = 'failed';
      active.note = job.error;
    }
    saveJob(job);
    emitJob(job.id, 'error', { id: job.id, error: job.error });
  } finally {
    jobLlmConfigs.delete(jobId);
    runningJobs.delete(jobId);
  }
}

export function createReportJob({ context, focusQuestions = [], depth = 'deep', llmConfig = null, ownerId = 'local' }) {
  const cleanContext = String(context || '').trim();
  if (!cleanContext) throw new Error('请先提供客观事实描述与关系上下文');
  if (cleanContext.length > 40000) throw new Error('上下文长度超过 40,000 字符上限');
  const normDepth = depth === 'quick' ? 'quick' : 'deep';
  const safeOwner = String(ownerId || 'local').replace(/[^a-zA-Z0-9_-]/g, '') || 'local';
  const id = `r_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const job = {
    id,
    ownerId: safeOwner,
    title: sanitizeOut(cleanContext.slice(0, 18).replace(/\s+/g, ' ')) + '…',
    status: 'queued',
    depth: normDepth,
    progress: 0,
    context: cleanContext,
    focusQuestions: Array.isArray(focusQuestions) ? focusQuestions.map(q => String(q).trim()).filter(Boolean) : [],
    stages: makeInitialStages(),
    facts: [],
    agreements: [],
    breaches: [],
    summary: '',
    sharedRoots: [],
    timelineChain: [],
    actionBoundaries: [],
    graphTrace: { seedNodes: [], highlightNodeIds: [], edgePairs: [], domains: [] },
    markdownReport: '',
    aiHandoffJson: null,
    logs: [],
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  saveJob(job);
  jobLlmConfigs.set(id, normalizeLlmConfig(llmConfig, true));
  setImmediate(() => { runPipeline(id).catch(() => {}); });
  return job;
}
