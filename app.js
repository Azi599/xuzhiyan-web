/* 许知言 · 知识星图主控：真实线上流式对话 + 本地后台深度脉络分析 + Blood WASM 全图联动 */
(function () {
  'use strict';

  const DEFAULT_API_BASE = 'https://swwdjx.top/advisor/api';
  const DEFAULT_REPORT_API = 'http://127.0.0.1:18790';
  const API_CONFIG_STORAGE_KEY = 'xzy_api_config_v1';
  const $ = id => document.getElementById(id);

  function defaultApiConfig() {
    return {
      provider: 'official',
      protocol: 'openai',
      endpoint: '',
      apiKey: '',
      model: '',
      authMode: 'auto',
      temperature: '',
      maxTokens: '',
      reasoningEffort: '',
      customHeaders: {},
      extraBody: {},
      systemPromptMode: 'append',
      systemPrompt: ''
    };
  }

  function loadApiConfig() {
    try {
      if (typeof localStorage === 'undefined') return defaultApiConfig();
      const raw = localStorage.getItem(API_CONFIG_STORAGE_KEY);
      if (!raw) return defaultApiConfig();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaultApiConfig();
      return {
        ...defaultApiConfig(),
        ...parsed,
        provider: parsed.provider === 'custom' ? 'custom' : 'official',
        customHeaders: parsed.customHeaders && typeof parsed.customHeaders === 'object' && !Array.isArray(parsed.customHeaders) ? parsed.customHeaders : {},
        extraBody: parsed.extraBody && typeof parsed.extraBody === 'object' && !Array.isArray(parsed.extraBody) ? parsed.extraBody : {}
      };
    } catch {
      return defaultApiConfig();
    }
  }

  function saveApiConfig(cfg) {
    apiConfig = {
      ...defaultApiConfig(),
      ...(cfg && typeof cfg === 'object' ? cfg : {}),
      provider: cfg?.provider === 'custom' ? 'custom' : 'official'
    };
    let stored=false;
    try {
      const raw=JSON.stringify(apiConfig);
      localStorage.setItem(API_CONFIG_STORAGE_KEY,raw);
      stored=localStorage.getItem(API_CONFIG_STORAGE_KEY)===raw;
    } catch {}
    syncApiButtonIndicator();
    syncSupportedModes();
    return stored;
  }

  function buildPayloadLlmConfig() {
    if (apiConfig.provider !== 'custom') return { provider: 'official' };
    return {
      provider: 'custom',
      protocol: apiConfig.protocol || 'openai',
      endpoint: apiConfig.endpoint || '',
      apiKey: apiConfig.apiKey || '',
      model: apiConfig.model || '',
      authMode: apiConfig.authMode || 'auto',
      temperature: apiConfig.temperature,
      maxTokens: apiConfig.maxTokens,
      reasoningEffort: apiConfig.reasoningEffort || '',
      customHeaders: apiConfig.customHeaders || {},
      extraBody: apiConfig.extraBody || {},
      systemPromptMode: apiConfig.systemPromptMode === 'replace' ? 'replace' : 'append',
      systemPrompt: apiConfig.systemPrompt || ''
    };
  }

  function syncApiButtonIndicator() {
    const btn = $('btnApiSettings');
    if (!btn) return;
    const isCustom = apiConfig.provider === 'custom';
    btn.classList.toggle('is-custom', isCustom);
    btn.title = isCustom ? '接口设置（自定义）' : '接口设置（官方）';
  }

  let apiConfig = loadApiConfig();

  function resolveApiBase() {
    try {
      const q = new URLSearchParams(window.location.search || '').get('api');
      if (q) {
        const u = new URL(q);
        if (u.protocol === 'http:' || u.protocol === 'https:') return u.href.replace(/\/+$/, '');
      }
      if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        const origin = window.location.origin;
        if (origin && origin !== 'null') return `${origin.replace(/\/+$/, '')}/api`;
      }
    } catch {}
    return `${DEFAULT_REPORT_API}/api`;
  }

  function resolveReportApi() {
    try {
      const q = new URLSearchParams(window.location.search || '').get('reportApi');
      if (q) {
        const u = new URL(q);
        if (u.protocol === 'http:' || u.protocol === 'https:') return u.href.replace(/\/+$/, '');
      }
      if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        const origin = window.location.origin;
        if (origin && origin !== 'null') return origin.replace(/\/+$/, '');
      }
    } catch {}
    return DEFAULT_REPORT_API;
  }

  let API_BASE = resolveApiBase();
  let explicitApiOverride = false;
  try { explicitApiOverride = Boolean(new URLSearchParams(window.location.search || '').get('api')); } catch {}
  let REPORT_API = resolveReportApi();
  let localChatReady = false;

  const canvas = $('graphCanvas');
  const stageViewport = $('stageViewport');
  const engineStatus = $('engineStatus');
  const statusDot = $('statusDot');
  const tooltip = $('nodeTooltip');

  const data = window.XZY_GRAPH_DATA || { meta: {}, nodes: [], links: [], claims: {} };
  const motionMedia = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  // 应用状态（必须在创建引擎前初始化，避免 resize 回调触发 TDZ）
  let viewMode = 'stage';      // 'stage' | 'chat' | 'deep'
  let workspace = 'live';      // 'live' | 'deep'
  const ANALYSIS_MODE_LABELS = {
    relationship: '关系脉络',
    conflict: '冲突复盘',
    decision: '重大决策',
    change: '长期变化'
  };
  const DEFAULT_HIGH_SAFETY_NOTICE = '若当前面临身体伤害、人身威胁或强迫控制，请优先确保自身安全，联系可信任的亲友或专业支持；紧急情况请直接拨打 110 或当地急救电话。';
  const DEFAULT_ATTENTION_SAFETY_NOTICE = '这段关系中出现了需要留意的边界压力信号，请先保留判断空间与关键记录，必要时寻求可靠支持。';
  let chatMode = true;         // true=简聊, false=深度
  let deepDepth = 'deep';      // 'quick' | 'deep'
  let analysisMode = 'relationship'; // 'relationship' | 'conflict' | 'decision' | 'change'
  let autoRotate = !motionMedia.matches;
  let history = [];
  let currentSessionId, confirmedMessages, activeRevision;
  let officialModes=null;
  function syncSupportedModes(){
    const deepOnly=apiConfig.provider!=='custom' && officialModes?.includes('deep') && !officialModes.includes('chat');
    for(const id of ['spotlightChatMode','chatModeChat']){
      const el=$(id);
      if(el)el.disabled=Boolean(deepOnly);
    }
    if (deepOnly) setMode(false);
  }
  let sessionSummary = '';
  let activeStreamCtrl = null;
  let activeReportCtrl = null;
  let activeReportJobId = null;
  let reportServiceOnline = false;
  let reportServiceProbePromise = null;
  let currentReport = null;
  let followScroll = true;
  let detailRequestSeq = 0;
  let reportListSeq = 0;
  let chatGen = 0;
  let apiTestSeq = 0;
  let activeDeleteReset = null;
  let layoutResizeTimer = null;
  let resizeObs = null;
  let lastFocusedBeforeModal = null;

  let engine = null;
  if (typeof window.createKnowledgeGraphEngine === 'function' && canvas) {
    engine = window.createKnowledgeGraphEngine(canvas, data, {
      pixelRatioCap: 2,
      getBottomInset: () => {
        const isMobile = (window.innerWidth || 1280) <= 720;
        if (isMobile && viewMode !== 'stage') return 64;
        if (viewMode === 'stage') return isMobile ? 174 : 212;
        return 66;
      },
      onContextRestored() {
        invalidate();
      },
      onWasmReady() {
        updateEngineBadge();
      }
    });
  }

  // 渲染循环状态
  let rafId = null;
  let prevTime = null;
  let clock = 0;
  let dirty = true;
  let sizeDirty = true;
  let pendingHover = null;
  let lastClickDown = null;
  const pointers = new Map();
  let lastDragSample = null;
  let multiTouchActive = false;

  function updateEngineBadge() {}

  function schedule() {
    if (!document.hidden && rafId === null) rafId = window.requestAnimationFrame(tick);
  }
  function invalidate() {
    dirty = true;
    schedule();
  }
  function markResize() {
    sizeDirty = true;
    invalidate();
  }

  function syncViewPresetButtons() {
    const preset = engine?.getCamera?.().preset || '3d';
    const b3 = $('btnView3D'), bt = $('btnViewTop');
    if (b3) {
      b3.classList.toggle('active', preset !== 'top');
      b3.setAttribute('aria-pressed', String(preset !== 'top'));
    }
    if (bt) {
      bt.classList.toggle('active', preset === 'top');
      bt.setAttribute('aria-pressed', String(preset === 'top'));
    }
  }

  function applyPreset(name) {
    if (!engine) return;
    if (name === 'top') setAutoRotate(false);
    if (typeof engine.setViewPreset === 'function') engine.setViewPreset(name);
    else engine.setCameraTarget({ yaw: -0.56, pitch: name === 'top' ? Math.PI * 0.5 : 0.307, zoom: 1.0 });
    hideTooltip();
    syncViewPresetButtons();
    invalidate();
  }

  function tick(now) {
    rafId = null;
    if (document.hidden || !engine) return;
    const dt = prevTime == null ? 0.016 : Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
    prevTime = now;

    if (sizeDirty && canvas) {
      const rect = canvas.getBoundingClientRect();
      engine.resize(rect.width || window.innerWidth, rect.height || window.innerHeight, window.devicePixelRatio || 1);
      sizeDirty = false;
      dirty = true;
    }

    const spinning = autoRotate && pointers.size === 0;
    if (spinning) {
      if (typeof engine.spinLocalY === 'function') engine.spinLocalY(dt * 0.14);
      else if (typeof engine.rotateBy === 'function') engine.rotateBy(dt * 12.0, 0);
      else {
        const cam = engine.getCamera();
        engine.setCameraTarget({ yaw: (cam.yaw || 0) + dt * 0.085 });
      }
      dirty = true;
    }

    const stepping = engine.stepCamera(dt);
    if (dirty || stepping || spinning) {
      clock += dt;
      engine.renderFrame(clock);
      dirty = false;
      updateEngineBadge();
      syncViewPresetButtons();
    }

    if (pendingHover) {
      showTooltip(pendingHover.clientX, pendingHover.clientY);
      pendingHover = null;
    }

    if (stepping || spinning || dirty) {
      schedule();
    } else {
      prevTime = null;
    }
  }

  function hideTooltip() {
    pendingHover = null;
    if (tooltip) tooltip.hidden = true;
  }

  function showTooltip(clientX, clientY) {
    if (!engine || !tooltip) return;
    const hit = engine.hitTest(clientX, clientY);
    if (!hit) {
      tooltip.hidden = true;
      return;
    }
    const ttLayer = $('ttLayer'), ttTitle = $('ttTitle'), ttType = $('ttType'), ttClaim = $('ttClaim');
    if (ttLayer) ttLayer.textContent = hit.layerLabel || hit.layer || '';
    if (ttType) ttType.textContent = hit.typeLabel || '';
    if (ttTitle) ttTitle.textContent = hit.title || hit.id || '';
    if (ttClaim) ttClaim.textContent = hit.claim || '';
    tooltip.hidden = false;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    tooltip.style.left = `${Math.max(12, Math.min(vw - 284, clientX + 14))}px`;
    tooltip.style.top = `${Math.max(64, Math.min(vh - 150, clientY + 14))}px`;
  }

  function clearGraphHighlights() {
    hideTooltip();
    document.querySelectorAll('.breach-card.active').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.focus-clear-btn').forEach(el => { el.hidden = true; });
    if (!engine) return;
    engine.setState({ highlightNodeIds: [], highlightEdges: [], activeDomain: null, dimAmbient: 1.0, coreEnergy: 1.0 });
    invalidate();
  }

  function syncAnalysisModeUI() {
    document.querySelectorAll('.intent-pill').forEach(btn => {
      const active = btn.dataset.mode === analysisMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });
  }

  function setAutoRotate(on) {
    autoRotate = Boolean(on);
    const btn = $('btnAutoRotate');
    if (btn) {
      btn.setAttribute('aria-pressed', String(autoRotate));
      btn.title = autoRotate ? '暂停旋转' : '自动旋转';
    }
    invalidate();
  }

  function zoomBy(factor, clientX, clientY) {
    if (!engine) return;
    if (typeof engine.zoomAt === 'function') engine.zoomAt(factor, clientX, clientY);
    else {
      const cam = engine.getCamera();
      engine.setCameraTarget({ zoom: (cam.zoom || 1) * factor });
    }
    hideTooltip();
    invalidate();
  }

  function resetCamera() {
    if (!engine) return;
    applyPreset('3d');
  }

  // 安全 DOM 轻量 Markdown 渲染（零 innerHTML）
  function appendInline(parent, text) {
    const s = String(text || '');
    const re = /\*\*([^*]+)\*\*/g;
    let last = 0, m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) parent.appendChild(document.createTextNode(s.slice(last, m.index)));
      const strong = document.createElement('strong');
      strong.textContent = m[1];
      parent.appendChild(strong);
      last = m.index + m[0].length;
    }
    if (last < s.length) parent.appendChild(document.createTextNode(s.slice(last)));
  }

  function renderSafeMarkdown(container, markdown) {
    container.replaceChildren();
    const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    let listEl = null;
    let listTag = '';
    const flushList = () => { listEl = null; listTag = ''; };

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        flushList();
        continue;
      }
      if (/^#{1,4}\s+/.test(line)) {
        flushList();
        const h = document.createElement('h3');
        appendInline(h, line.replace(/^#{1,4}\s+/, ''));
        container.appendChild(h);
        continue;
      }
      if (/^>\s*/.test(line)) {
        flushList();
        const bq = document.createElement('blockquote');
        appendInline(bq, line.replace(/^>\s*/, ''));
        container.appendChild(bq);
        continue;
      }
      const ul = line.match(/^[-*•]\s+(.+)/);
      if (ul) {
        if (listTag !== 'ul') {
          listEl = document.createElement('ul');
          listTag = 'ul';
          container.appendChild(listEl);
        }
        const li = document.createElement('li');
        appendInline(li, ul[1]);
        listEl.appendChild(li);
        continue;
      }
      const ol = line.match(/^\d+[.)、]\s+(.+)/);
      if (ol) {
        if (listTag !== 'ol') {
          listEl = document.createElement('ol');
          listTag = 'ol';
          container.appendChild(listEl);
        }
        const li = document.createElement('li');
        appendInline(li, ol[1]);
        listEl.appendChild(li);
        continue;
      }
      flushList();
      const p = document.createElement('p');
      appendInline(p, line);
      container.appendChild(p);
    }
  }

  // 模式与布局切换
  function syncModeButtons() {
    for (const [id, active] of [
      ['spotlightChatMode', chatMode],
      ['spotlightDeepMode', !chatMode],
      ['chatModeChat', chatMode],
      ['chatModeDeep', !chatMode]
    ]) {
      const el = $(id);
      if (!el) continue;
      el.classList.toggle('active', active);
      el.setAttribute('aria-pressed', String(active));
    }
  }

  function applyLayoutClasses() {
    document.body.classList.toggle('mode-stage', viewMode === 'stage');
    document.body.classList.toggle('mode-chat', viewMode === 'chat');
    document.body.classList.toggle('mode-deep', viewMode === 'deep');
    document.body.classList.toggle('workspace-live', workspace === 'live');
    document.body.classList.toggle('workspace-deep', workspace === 'deep');

    const chatDock = $('chatDock');
    const deepDock = $('deepDock');
    const spotlightDock = $('spotlightDock');
    if (chatDock) chatDock.hidden = viewMode !== 'chat';
    if (deepDock) deepDock.hidden = viewMode !== 'deep';
    if (spotlightDock) spotlightDock.hidden = viewMode !== 'stage';

    const wsLive = $('wsLiveBtn'), wsDeep = $('wsDeepBtn');
    if (wsLive) wsLive.setAttribute('aria-selected', String(workspace === 'live'));
    if (wsDeep) wsDeep.setAttribute('aria-selected', String(workspace === 'deep'));

    hideTooltip();
    markResize();
    if (layoutResizeTimer) clearTimeout(layoutResizeTimer);
    layoutResizeTimer = setTimeout(() => {
      layoutResizeTimer = null;
      markResize();
    }, 460);
  }

  function openChat() {
    workspace = 'live';
    viewMode = 'chat';
    applyLayoutClasses();
  }
  function resetDeleteConfirm() {
    if (typeof activeDeleteReset === 'function') {
      activeDeleteReset();
      activeDeleteReset = null;
    }
  }

  function closeChat() {
    resetDeleteConfirm();
    if (viewMode === 'deep') workspace = 'live';
    viewMode = 'stage';
    applyLayoutClasses();
  }
  function switchWorkspace(target, opts = {}) {
    resetDeleteConfirm();
    if (target === 'deep') {
      workspace = 'deep';
      viewMode = 'deep';
      applyLayoutClasses();
      if (!opts.skipProbe) checkReportService();
      return;
    }
    workspace = 'live';
    viewMode = history.length || activeStreamCtrl ? 'chat' : 'stage';
    applyLayoutClasses();
  }
  function setMode(isChat) {
    if(isChat && apiConfig.provider!=='custom' && officialModes?.includes('deep') && !officialModes.includes('chat'))return;
    chatMode = Boolean(isChat);
    syncModeButtons();
  }

  // 连接探测（静默无技术文案）
  async function checkLiveHealth() {
    if (!explicitApiOverride) {
      const localInfo = await probeReportUrl(REPORT_API);
      if (localInfo) {
        localChatReady = localInfo.chatReady===true;
        officialModes=localInfo.terminalModes || null;
        syncSupportedModes();
        API_BASE = `${REPORT_API}/api`;
        if (statusDot) {
          statusDot.dataset.online = String(localChatReady);
          statusDot.title = localChatReady?'在线':'回答服务暂不可用';
        }
        return;
      }
    }
    try {
      const res = await fetch(`${API_BASE}/health`, { headers: { Accept: 'application/json' } });
      let ok = res.ok;
      if (ok) {
        try {
          const j = await res.json();
          if (!j || j.ok===false || j.chatReady===false) ok=false;
        } catch {
          ok = false;
        }
      }
      if (statusDot) {
        statusDot.dataset.online = String(ok);
        statusDot.title = ok ? '在线' : '离线';
      }
    } catch {
      if (statusDot) {
        statusDot.dataset.online = 'false';
        statusDot.title = '离线';
      }
    }
  }

  // 裁剪历史消息（对齐小程序协议）
  function buildTrimmedHistory() {
    const recent = history.slice(-12);
    return recent.map((item, idx) => {
      if (item.role !== 'assistant') return { role: item.role, content: String(item.content || '') };
      const limit = idx === recent.length - 1 ? (chatMode ? 900 : 3000) : 350;
      const text = String(item.content || '');
      return { role: 'assistant', content: text.length > limit ? text.slice(0, limit) : text };
    });
  }

  function autoGrowTextarea(el) {
    if (!el || !el.style) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(116, Math.max(26, el.scrollHeight || 26))}px`;
  }

  function syncSendButtons() {
    const sIn = $('spotlightInput'), sBtn = $('spotlightSend');
    if (sBtn) sBtn.disabled = !(sIn && sIn.value.trim());
    const cIn = $('chatInput'), cBtn = $('chatSendBtn');
    if (cBtn) {
      const streaming = Boolean(activeStreamCtrl);
      cBtn.classList.toggle('is-streaming', streaming);
      cBtn.setAttribute('aria-label', streaming ? '停止' : '发送');
      cBtn.disabled = !streaming && !(cIn && cIn.value.trim());
    }
  }

  function scrollChatBottom(force = false) {
    const box = $('chatMessages');
    if (!box) return;
    if (force || followScroll) box.scrollTop = box.scrollHeight || 1e7;
  }

  function createAssistantNode() {
    const box = $('chatMessages');
    const hint = $('chatEmptyHint');
    if (hint) hint.hidden = true;
    const wrap = document.createElement('div');
    wrap.className = 'msg msg-assistant';
    const tagsEl = document.createElement('div');
    tagsEl.className = 'msg-tags';
    tagsEl.hidden = true;
    const thinkEl = document.createElement('div');
    thinkEl.className = 'thinking-row';
    const dots = document.createElement('span');
    dots.className = 'thinking-dots';
    dots.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
    const thinkLabel = document.createElement('span');
    thinkLabel.textContent = '思考中…';
    thinkEl.append(dots, thinkLabel);
    const bodyEl = document.createElement('div');
    bodyEl.className = 'md-body md-stream';
    const errEl = document.createElement('div');
    errEl.className = 'error-inline';
    errEl.hidden = true;
    wrap.append(tagsEl, thinkEl, bodyEl, errEl);
    if (box) box.appendChild(wrap);
    return { wrap, tagsEl, thinkEl, thinkLabel, bodyEl, errEl };
  }

  function appendUserBubble(text) {
    const box = $('chatMessages');
    const hint = $('chatEmptyHint');
    if (hint) hint.hidden = true;
    const wrap = document.createElement('div');
    wrap.className = 'msg msg-user';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;
    wrap.appendChild(bubble);
    if (box) box.appendChild(wrap);
  }

  function showInlineError(ui, message, retryQuery) {
    if (!ui || !ui.errEl) return;
    ui.errEl.replaceChildren();
    const span = document.createElement('span');
    span.textContent = message;
    ui.errEl.appendChild(span);
    if (retryQuery) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'retry-btn';
      btn.textContent = '重试';
      btn.addEventListener('click', () => {
        ui.wrap?.remove?.();
        const retryUi = createAssistantNode();
        followScroll = true;
        scrollChatBottom(true);
        connectSSE(`${API_BASE}/ask-stream`, { query: retryQuery, chatMode:ui.requestMode??chatMode,operationId:ui.operationId }, retryUi);
      });
      ui.errEl.appendChild(btn);
    }
    ui.errEl.hidden = false;
  }

  function parseTopic(obj) {
    if (!obj || typeof obj !== 'object') return '';
    return [obj.category, obj.subCategory, obj.leaf].filter(Boolean).join(' · ');
  }

  function extractHighlightIds(meta) {
    const trace = meta?.axiomTrace;
    if (!trace || typeof trace !== 'object') return [];
    const ids = new Set();
    if (Array.isArray(trace.graphHighlightIds)) trace.graphHighlightIds.forEach(id => id && ids.add(String(id)));
    if (Array.isArray(trace.coreIds)) trace.coreIds.forEach(id => id && ids.add(String(id)));
    if (Array.isArray(trace.axioms)) {
      trace.axioms.forEach(a => {
        if (typeof a === 'string') ids.add(a);
        else if (a?.id) ids.add(String(a.id));
      });
    }
    return Array.from(ids);
  }

  // 流式 SSE 请求（严禁添加任何自定义 CORS 头）
  async function connectSSE(endpoint, payload = {}, ui = null) {
    if (activeStreamCtrl) {
      activeStreamCtrl.abort();
      activeStreamCtrl = null;
    }
    const queryText = String(payload.query || '').trim();
    const useChat = payload.chatMode !== undefined ? Boolean(payload.chatMode) : chatMode;
    const operationId=payload.operationId||newOperation();
    if(ui){ui.operationId=operationId;ui.requestMode=useChat;}
    const reqBody = {
      query: queryText, operationId, sessionId:currentSessionId, expectedMessages:confirmedMessages,
      mode: useChat ? 'chat' : 'deep',
      chat_mode: useChat,
      history: Array.isArray(payload.history) ? payload.history : buildTrimmedHistory(),
      session_summary: payload.session_summary !== undefined ? payload.session_summary : sessionSummary,
      llmConfig: payload.llmConfig || buildPayloadLlmConfig()
    };

    const ctrl = new AbortController();
    const myGen = chatGen;
    activeStreamCtrl = ctrl;
    syncSendButtons();

    let accumulated = '';
    let pendingDelta = '';
    let flushTimer = null;
    let reader = null;
    let finished = false;

    const flushDelta = () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (myGen !== chatGen || !pendingDelta || !ui) return;
      ui.thinkEl.hidden = true;
      accumulated += pendingDelta;
      pendingDelta = '';
      ui.bodyEl.textContent = accumulated;
      scrollChatBottom(false);
    };

    const canTouchGraph = () => myGen === chatGen && workspace === 'live' && viewMode === 'chat';

    const dispatchBlock = block => {
      if (myGen !== chatGen) return true;
      let eventName = '';
      const dataLines = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
      }
      const raw = dataLines.join('\n');
      if (!raw) return false;
      if (raw === '[DONE]') return false;
      let obj;
      try { obj = JSON.parse(raw); } catch { return false; }

      if (eventName === 'meta') {
        const tags = Array.isArray(obj.floatingTags) ? obj.floatingTags.slice(0, 3) : [];
        if (ui && tags.length) {
          ui.tagsEl.replaceChildren();
          tags.forEach(t => {
            const chip = document.createElement('span');
            chip.className = 'tag-chip';
            chip.textContent = String(t);
            ui.tagsEl.appendChild(chip);
          });
          ui.tagsEl.hidden = false;
        }
        const ids = extractHighlightIds(obj);
        if (engine && canTouchGraph()) {
          if (ids.length) engine.traceFromNodes(ids, 2);
          engine.setState({ coreEnergy: 1.24, dimAmbient: 0.62 });
          invalidate();
        }
      } else if (eventName === 'route') {
        const topic = parseTopic(obj);
        const topicEl = $('chatTopic');
        if (topic && topicEl) topicEl.textContent = topic;
        if (engine && obj.category && canTouchGraph()) {
          engine.focusDomain(obj.category);
          invalidate();
        }
      } else if (eventName === 'thinking') {
        const ticks = Number(obj.ticks || 0);
        if (ui && ui.thinkLabel && !accumulated) {
          ui.thinkLabel.textContent = '思考中…';
        }
        if (engine && canTouchGraph()) {
          engine.setState({ coreEnergy: Math.min(1.55, 1.08 + ticks * 0.09) });
          invalidate();
        }
      } else if (eventName === 'tree_bloom') {
        const topic = parseTopic(obj);
        const topicEl = $('chatTopic');
        if (topic && topicEl) topicEl.textContent = topic;
        if (engine && canTouchGraph()) {
          engine.triggerBloom(obj.category || '');
          invalidate();
        }
      } else if (eventName === 'delta') {
        const piece = typeof obj.text === 'string' ? obj.text : '';
        if (piece) {
          pendingDelta += piece;
          if (!flushTimer) flushTimer = setTimeout(flushDelta, 24);
        }
      } else if (eventName === 'done') {
        flushDelta();
        finished = true;
        const finalText = typeof obj.reply === 'string' && obj.reply.trim() ? obj.reply : accumulated;
        if (!finalText.trim() || obj.saved===false) {
          if(ui) { ui.thinkEl.hidden=true;showInlineError(ui,'回答未完成或未能保存',queryText); }
          return true;
        }
        if (ui) {
          ui.thinkEl.hidden = true;
          ui.bodyEl.classList.remove('md-stream');
          renderSafeMarkdown(ui.bodyEl, finalText);
          scrollChatBottom(false);
        }
        if (typeof obj.sessionId==='string' && obj.sessionId) currentSessionId=obj.sessionId;
        if (Number.isSafeInteger(obj.messageCount)) confirmedMessages=obj.messageCount;
        if (typeof obj.sessionSummary === 'string') sessionSummary = obj.sessionSummary;
        const topic = parseTopic(obj);
        const topicEl = $('chatTopic');
        if (topic && topicEl) topicEl.textContent = topic;
        if (queryText && finalText) {
          history.push({ role: 'user', content: queryText });
          history.push({ role: 'assistant', content: finalText });
          if (history.length > 24) history = history.slice(-24);
        }
        if (engine && canTouchGraph()) {
          engine.setState({ coreEnergy: 1.08, dimAmbient: 0.72 });
          invalidate();
        }
        return true;
      } else if (eventName === 'error') {
        flushDelta();
        if (ui) {
          ui.thinkEl.hidden = true;
          showInlineError(ui, obj.message || obj.error || '这次回复没有完成，请稍后重试。', queryText);
        }
        finished = true;
        return true;
      }
      return false;
    };

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'text/event-stream'
        },
        body: JSON.stringify(reqBody),
        signal: ctrl.signal
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (!ctrl.signal.aborted) {
        const { value, done } = await reader.read();
        if (ctrl.signal.aborted) break;
        if (value) buf += decoder.decode(value, { stream: !done });
        else if (done) buf += decoder.decode();
        const parts = buf.split(/\r?\n\r?\n/);
        buf = done ? '' : (parts.pop() ?? '');
        for (const p of parts) {
          if (dispatchBlock(p)) {
            if (!done) await reader.cancel().catch(() => {});
            return;
          }
        }
        if (done) {
          if (buf.trim()) dispatchBlock(buf);
          break;
        }
      }
      flushDelta();
      if (!finished && !ctrl.signal.aborted && ui) {
        ui.thinkEl.hidden = true;
        showInlineError(ui, '连接提前中断了，已为你保留收到的内容。', queryText);
      }
    } catch (err) {
      flushDelta();
      if (ctrl.signal.aborted) {
        if (myGen === chatGen && ui) {
          ui.thinkEl.hidden = true;
          if (accumulated.trim()) {
            ui.bodyEl.classList.remove('md-stream');
            renderSafeMarkdown(ui.bodyEl, accumulated);
          }
        }
        return;
      }
      if (myGen === chatGen && ui) {
        ui.thinkEl.hidden = true;
        showInlineError(ui, '暂时无法连接到许知言服务，请检查网络后重试。', queryText);
      }
    } finally {
      if (flushTimer) clearTimeout(flushTimer);
      try { reader?.releaseLock(); } catch {}
      if (activeStreamCtrl === ctrl) activeStreamCtrl = null;
      syncSendButtons();
    }
  }

  function sendQuery(rawText) {
    const q = String(rawText || '').trim();
    if (!q || activeStreamCtrl) return;
    openChat();
    followScroll = true;
    appendUserBubble(q);
    const ui = createAssistantNode();
    scrollChatBottom(true);
    const sIn = $('spotlightInput'), cIn = $('chatInput');
    if (sIn) { sIn.value = ''; autoGrowTextarea(sIn); }
    if (cIn) { cIn.value = ''; autoGrowTextarea(cIn); }
    syncSendButtons();
    connectSSE(`${API_BASE}/ask-stream`, { query: q, chatMode }, ui);
  }

  function resetConversation() {
    chatGen++;
    if (activeStreamCtrl) {
      activeStreamCtrl.abort();
      activeStreamCtrl = null;
    }
    history = [];
    currentSessionId=undefined;
    confirmedMessages=undefined;
    sessionSummary = '';
    const box = $('chatMessages');
    if (box) {
      const hint = document.createElement('p');
      hint.id = 'chatEmptyHint';
      hint.className = 'empty-hint';
      hint.textContent = '说说眼下的处境。';
      box.replaceChildren(hint);
    }
    const topicEl = $('chatTopic');
    if (topicEl) topicEl.textContent = '实时对话';
    if (engine) {
      engine.setState({ highlightNodeIds: [], highlightEdges: [], activeDomain: null, dimAmbient: 1.0, coreEnergy: 1.0 });
      resetCamera();
    }
    syncSendButtons();
  }

  // ===== 模式 B：深度脉络后台服务 =====
  async function probeReportUrl(base) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
    try {
      const res = await fetch(`${base}/api/health`, {
        headers: { Accept: 'application/json' },
        ...(ctrl ? { signal: ctrl.signal } : {})
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json && json.ok && json.service === 'xuzhiyan-deep-analysis' ? json : null;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function checkReportService(opts = {}) {
    if (reportServiceProbePromise && !opts.force) return reportServiceProbePromise;
    const bar = $('deepServiceStatus');
    reportServiceProbePromise = (async () => {
      let info = await probeReportUrl(REPORT_API);
      if (!info && REPORT_API !== DEFAULT_REPORT_API) {
        info = await probeReportUrl(DEFAULT_REPORT_API);
        if (info) REPORT_API = DEFAULT_REPORT_API;
      }
      reportServiceOnline = Boolean(info);
      if (!bar) return reportServiceOnline;
      if (info) {
        bar.hidden = true;
        bar.dataset.state = 'online';
        bar.textContent = '';
        if (!opts.skipListLoad) loadReportList();
      } else {
        bar.hidden = false;
        bar.dataset.state = 'offline';
        bar.textContent = '服务未连接';
      }
      return reportServiceOnline;
    })().finally(() => {
      reportServiceProbePromise = null;
    });
    return reportServiceProbePromise;
  }

  function switchDeepTab(tab, opts = {}) {
    resetDeleteConfirm();
    const isNew = tab === 'new';
    const tn = $('deepTabNew'), tl = $('deepTabList');
    const pn = $('deepNewPanel'), pl = $('deepListPanel');
    if (tn) { tn.classList.toggle('active', isNew); tn.setAttribute('aria-selected', String(isNew)); }
    if (tl) { tl.classList.toggle('active', !isNew); tl.setAttribute('aria-selected', String(!isNew)); }
    if (pn) pn.hidden = !isNew;
    if (pl) pl.hidden = isNew;
    if (isNew) syncAnalysisModeUI();
    if (!isNew && reportServiceOnline && !opts.skipLoad) loadReportList();
  }

  function renderProgressCard(data) {
    const card = $('deepProgressCard');
    const title = $('deepProgressTitle');
    const pct = $('deepProgressPct');
    const bar = $('deepProgressBar');
    const list = $('deepStageList');
    const log = $('deepLogText');
    const actions = $('deepProgressActions');
    if (!card) return;
    card.hidden = false;
    const p = Math.max(0, Math.min(100, Number(data.progress ?? 0)));
    if (title && data.title) title.textContent = data.title;
    if (pct && data.progress !== undefined) pct.textContent = `${p}%`;
    if (bar && bar.firstElementChild && data.progress !== undefined) bar.firstElementChild.style.width = `${p}%`;
    if (list && Array.isArray(data.stages)) {
      list.replaceChildren();
      const iconMap = {
        pending: '待命',
        running: '进行中',
        done: '已完成',
        failed: '失败',
        cancelled: '已取消',
        interrupted: '已中断'
      };
      for (const st of data.stages) {
        const li = document.createElement('li');
        li.className = 'stage-item';
        li.dataset.status = st.status || 'pending';
        const left = document.createElement('span');
        left.textContent = st.label || st.key;
        const right = document.createElement('span');
        right.textContent = iconMap[st.status] || st.status;
        li.append(left, right);
        list.appendChild(li);
      }
    }
    if (log && data.log !== undefined) log.textContent = data.log;
    if (actions) {
      const canCancel = Boolean(activeReportJobId) && (data.status === 'queued' || data.status === 'running' || !data.status);
      actions.hidden = !canCancel;
    }
  }

  function newOperation(){
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return 'op-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
  }
  function postOptions(payload){
    return {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)};
  }

  const activity = new Map();
  function pendingMutation(kind, content) {
    const key=JSON.stringify(content);
    const old=activity.get(kind);
    if (old?.key===key) return old.id;
    const id=newOperation();
    activity.set(kind,{id,key});
    return id;
  }

  async function stopJob(id,revision) {
    const kind='cancel:'+id;
    const operationId=pendingMutation(kind,[id,revision]);
    const res=await fetch(REPORT_API+'/api/reports/'+encodeURIComponent(id)+'/cancel',
      postOptions({operationId,expectedRevision:revision}));
    const receipt=await res.json();
    if(!res.ok || !receipt?.status) throw new Error('取消未确认，请刷新重试');
    activity.delete(kind);
    return receipt;
  }

  function terminalCard(item) {
    const labels={cancelled:'分析已取消',interrupted:'分析已中断',failed:'分析未完成',completed:'分析已完成',deleted:'报告已删除'};
    renderProgressCard({title:labels[item.status]||'报告状态已更新',status:item.status,
      progress:item.status==='completed'?100:item.progress,log:item.error||item.warnings?.[0]||''});
  }

  async function cancelActiveReport() {
    if (!activeReportJobId) return;
    const id=activeReportJobId;
    const btn=$('deepCancelBtn');
    if(btn)btn.disabled=true;
    try {
      const result=await stopJob(id,activeRevision);
      if(activeReportJobId!==id)return;
      if(!['cancelled','failed','completed','interrupted'].includes(result.status)){
        renderProgressCard({log:'报告已更新，请核对当前进度'});return;
      }
      activeReportCtrl?.abort();
      activeReportCtrl=null;
      activeReportJobId=null;
      terminalCard(result);
      await loadReportList();
    } catch {
      if(activeReportJobId===id)renderProgressCard({log:'取消未确认，请刷新重试'});
    } finally {if(btn)btn.disabled=false;}
  }

  async function reconcileProgress(id,ctrl,attempt){
    if(ctrl.signal.aborted || activeReportCtrl!==ctrl)return;
    renderProgressCard({title:'正在核对进度',log:'连接中断，已保留任务'});
    try {
      const res=await fetch(REPORT_API+'/api/reports/'+encodeURIComponent(id),{signal:ctrl.signal,cache:'no-store'});
      if ([401,403,404,410].includes(res.status)) {
        if (ctrl.signal.aborted || activeReportCtrl!==ctrl) return;
        activeReportJobId=null;
        terminalCard({status:[404,410].includes(res.status)?'deleted':'interrupted',error:'请刷新历史报告'});
        return;
      }
      const {report}=await res.json();
      if(ctrl.signal.aborted || activeReportCtrl!==ctrl)return;
      if(!res.ok || !report)throw new Error();
      if(!['running','queued'].includes(report.status)){
        activeReportJobId=null;
        terminalCard(report);
        await loadReportList();
        return;
      }
      activeRevision=report.revision;
      renderProgressCard({...report,title:'分析仍在进行',log:'连接中断，可在历史报告查看进度'});
      if (attempt<2) {
        const timer=setTimeout(()=>{
          if(activeReportJobId===id && !ctrl.signal.aborted)void watchReportStream(id,attempt+1);
        },1200*(attempt+1));
        timer?.unref?.();
      } else {
        activeReportJobId=null;
        renderProgressCard({title:'请在历史报告中查看进度',status:'interrupted',log:''});
      }
    } catch {
      if(!ctrl.signal.aborted && activeReportCtrl===ctrl){
        activeReportJobId=null;
        renderProgressCard({title:'暂时无法确认进度',log:'请在历史报告中刷新'});
      }
    }
  }


  async function watchReportStream(jobId,attempt=0) {
    if (activeReportCtrl) activeReportCtrl.abort();
    const ctrl = new AbortController();
    activeReportCtrl = ctrl;
    activeReportJobId = jobId;
    let reader = null;
    try {
      const res = await fetch(`${REPORT_API}/api/reports/${encodeURIComponent(jobId)}/stream`, {
        headers: { Accept: 'text/event-stream' },
        signal: ctrl.signal
      });
      if (ctrl.signal.aborted) return;
      if (!res.ok || !res.body) throw new Error('进度暂不可用');
      reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (!ctrl.signal.aborted) {
        const { value, done } = await reader.read();
        if (ctrl.signal.aborted) break;
        if (value) buf += decoder.decode(value, { stream: !done });
        const parts = buf.split(/\r?\n\r?\n/);
        buf = done ? '' : (parts.pop() ?? '');
        for (const p of parts) {
          let ev = '', raw = '';
          for (const line of p.split(/\r?\n/)) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) raw += line.slice(5).trim();
          }
          if (!raw) continue;
          let obj;
          try { obj = JSON.parse(raw); } catch { continue; }
          if (activeReportCtrl!==ctrl) return;
          if (Number.isSafeInteger(obj.revision)) activeRevision=obj.revision;
          if (ev==='warning')renderProgressCard({log:obj.warning||'部分资料未能读取'});
          if (ev === 'snapshot' || ev === 'progress') renderProgressCard({...obj,log:obj.log||obj.warnings?.[0]||''});
          if (ev === 'breach' && obj.breach && engine && viewMode === 'deep' && workspace === 'deep') {
            if (Array.isArray(obj.breach.seedNodes) && obj.breach.seedNodes.length) {
              engine.traceFromNodes(obj.breach.seedNodes, 2);
              if (obj.breach.domain) engine.focusDomain(obj.breach.domain);
              invalidate();
            }
          }
          if (ev === 'done') {
            if (activeReportJobId === jobId) activeReportJobId = null;
            const wasViewingNew = !$('deepNewPanel')?.hidden;
            const seqBefore = detailRequestSeq;
            renderProgressCard({ title: '分析已完成', status: 'completed', progress: 100, log: '深度报告已生成，正在打开脉络详情…' });
            await loadReportList();
            if (!ctrl.signal.aborted && viewMode === 'deep' && detailRequestSeq === seqBefore && (wasViewingNew || currentReport?.id === jobId)) {
              await openReportDetail(jobId);
              switchDeepTab('list');
            }
            return;
          }
          if (ev === 'cancelled') {
            if (activeReportJobId === jobId) activeReportJobId = null;
            renderProgressCard({ title: '分析已取消', status: 'cancelled', log: '任务已取消。' });
            await loadReportList();
            return;
          }
          if (ev === 'interrupted') {
            if (activeReportJobId === jobId) activeReportJobId = null;
            renderProgressCard({ title: '分析已中断', status: 'interrupted', log: '服务重启导致分析中断，可在报告详情中补充后继续。' });
            await loadReportList();
            return;
          }
          if (ev === 'error') {
            if (activeReportJobId === jobId) activeReportJobId = null;
            renderProgressCard({ title: '分析未完成', status: 'failed', log: `分析失败：${obj.error || '请检查模型配置后重试'}` });
            await loadReportList();
            return;
          }
        }
        if (done) break;
      }
    } catch {
      // A closed stream without a terminal event needs a state read, never a new POST.
    } finally {
      try {
        if (ctrl.signal.aborted && reader) await reader.cancel().catch(() => {});
      } catch {}
      try { reader?.releaseLock(); } catch {}
      if (activeReportCtrl===ctrl && activeReportJobId===jobId && !ctrl.signal.aborted) {
        await reconcileProgress(jobId,ctrl,attempt);
      }
      if (activeReportCtrl===ctrl && (ctrl.signal.aborted || activeReportJobId!==jobId)) activeReportCtrl=null;
    }
  }

  async function submitDeepReport() {
    const ctxEl = $('deepContextInput');
    const focusEl = $('deepFocusInput');
    const btn = $('deepSubmitBtn');
    const context = String(ctxEl?.value || '').trim();
    if (!context || btn?.disabled) return;
    if (activeReportJobId && activeReportCtrl && !activeReportCtrl.signal.aborted) {
      renderProgressCard({log:'请先在历史报告中核对上次进度'});
      await watchReportStream(activeReportJobId,2);return;
    }
    if (!reportServiceOnline) {
      await checkReportService();
      if (!reportServiceOnline) return;
    }
    const focusRaw = String(focusEl?.value || '').trim();
    const focusQuestions = focusRaw ? focusRaw.split(/[;\n；]+/).map(s => s.trim()).filter(Boolean) : [];
    if (btn) btn.disabled = true;
    if (activeReportCtrl) {
      activeReportCtrl.abort();
      activeReportCtrl = null;
    }
    activeReportJobId = null;
    renderProgressCard({ title: '正在创建后台分析任务…', status: 'queued', progress: 4, stages: [], log: '' });
    try {
      const res = await fetch(`${REPORT_API}/api/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({context,focusQuestions,depth:deepDepth,analysisMode,llmConfig:buildPayloadLlmConfig(),
          operationId:pendingMutation('create',[context,focusQuestions,deepDepth,analysisMode])})
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '提交失败');
      activity.delete('create');activeRevision=data.revision;
      await watchReportStream(data.jobId);
    } catch (err) {
      activeReportJobId = null;
      renderProgressCard({ title: '提交未成功', status: 'failed', progress: 0, log: err?.message || '无法连接本地服务' });
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function loadReportList() {
    const box = $('deepReportList');
    if (!box || !reportServiceOnline) return;
    const myListSeq = ++reportListSeq;
    try {
      const res = await fetch(`${REPORT_API}/api/reports`);
      const json = await res.json();
      if (myListSeq !== reportListSeq) return;
      if(!res.ok || json.ok===false || !Array.isArray(json.items))throw new Error();
      const items=json.items;
      box.replaceChildren();
      if (!items.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-hint';
        empty.textContent = '暂无历史报告';
        box.appendChild(empty);
        return;
      }
      const statusLabel = { queued: '排队中', running: '分析中', completed: '已完成', failed: '未完成', cancelled: '已取消', interrupted: '已中断' };
      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.reportId = item.id;
        btn.className = 'report-item' + (currentReport?.id === item.id ? ' active' : '');
        const head = document.createElement('div');
        head.className = 'report-item-head';
        const t = document.createElement('span');
        t.textContent = item.title || '关系脉络分析';
        const s = document.createElement('span');
        s.textContent = `${statusLabel[item.status] || item.status} · ${item.progress || 0}%`;
        head.append(t, s);
        const meta = document.createElement('div');
        meta.className = 'report-item-meta';
        meta.textContent = `${item.breachCount || 0} 处 · ${item.depth === 'quick' ? '快速' : '深度'}`;
        btn.append(head, meta);
        btn.addEventListener('click', () => openReportDetail(item.id));
        box.appendChild(btn);
      }
    } catch {
      if(myListSeq!==reportListSeq)return;
      box.querySelector?.('.list-retry')?.remove?.();
      const retry=document.createElement('button');
      retry.type='button';retry.className='ghost-pill list-retry';
      retry.textContent='历史报告加载失败，重试';
      retry.addEventListener('click',loadReportList);
      if(box.prepend)box.prepend(retry);else box.appendChild(retry);
    }
  }

  async function copyText(text, btn, doneLabel) {
    if (btn.disabled) return;
    const old = btn.textContent;
    btn.disabled = true;
    try {
      if (!text || !navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      btn.textContent = doneLabel;
    } catch {
      btn.textContent = '复制失败';
    } finally {
      setTimeout(() => { btn.textContent = old; btn.disabled = false; }, 1600);
    }
  }

  function setDetailViewActive(active) {
    const listPanel = $('deepListPanel');
    const listBox = $('deepReportList');
    if (listPanel) listPanel.classList.toggle('is-detail-view', Boolean(active));
    if (listBox) listBox.hidden = Boolean(active);
  }

  function exitReportDetail() {
    resetDeleteConfirm();
    detailRequestSeq++;
    const detail = $('deepReportDetail');
    if (detail) detail.replaceChildren();
    currentReport = null;
    clearGraphHighlights();
    setDetailViewActive(false);
    $('deepReportList')?.querySelectorAll('.report-item').forEach(el => el.classList.remove('active'));
    const sc = detail?.closest('.dock-scroll');
    if (sc) sc.scrollTop = 0;
  }

  function renderDetailFallback(detail, message, jobId) {
    const wrap = document.createElement('div');
    wrap.className = 'detail-error';
    const p = document.createElement('p');
    p.style.margin = '0';
    p.textContent = message;
    const actions = document.createElement('div');
    actions.className = 'detail-error-actions';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'ghost-pill';
    retry.textContent = '再试一次';
    retry.addEventListener('click', () => openReportDetail(jobId));
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'ghost-pill';
    back.textContent = '返回列表';
    back.addEventListener('click', () => {
      exitReportDetail();
      loadReportList();
    });
    actions.append(retry, back);
    wrap.append(p, actions);
    detail.replaceChildren(wrap);
  }

  async function openReportDetail(jobId) {
    const detail = $('deepReportDetail');
    if (!detail) return;
    resetDeleteConfirm();
    const mySeq = ++detailRequestSeq;
    clearGraphHighlights();
    setDetailViewActive(true);
    const scTop = detail.closest('.dock-scroll');
    if (scTop) scTop.scrollTop = 0;
    const loading = document.createElement('div');
    loading.className = 'detail-loading';
    loading.textContent = '正在载入脉络详情…';
    detail.replaceChildren(loading);
    if (!reportServiceOnline) {
      await checkReportService({ skipListLoad: true });
      if (mySeq !== detailRequestSeq) return;
    }
    if (!reportServiceOnline) {
      renderDetailFallback(detail, '暂时无法连接到服务，请稍后重试。', jobId);
      return;
    }
    try {
      const res = await fetch(`${REPORT_API}/api/reports/${encodeURIComponent(jobId)}`);
      const json = await res.json().catch(() => ({}));
      if (mySeq !== detailRequestSeq) return;
      if (!res.ok || !json.report) {
        renderDetailFallback(detail, json?.error || '未能载入这份报告，可能已被删除或无权查看。', jobId);
        return;
      }
      const r = json.report;
      currentReport = r;
      $('deepReportList')?.querySelectorAll('.report-item').forEach(el => {
        el.classList.toggle('active', el.dataset.reportId === r.id);
      });
      detail.replaceChildren();

      // 详情顶部工具栏（返回列表 + 二次确认删除）
      const toolbar = document.createElement('div');
      toolbar.className = 'detail-toolbar';
      const btnBack = document.createElement('button');
      btnBack.type = 'button';
      btnBack.className = 'detail-back-btn';
      btnBack.textContent = '← 历史列表';
      btnBack.addEventListener('click', exitReportDetail);
      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'detail-delete-btn';
      btnDel.textContent = '删除';
      let confirmTimer = null;
      const revertDeleteBtn = () => {
        clearTimeout(confirmTimer);
        confirmTimer = null;
        if (!btnDel.isConnected) return;
        btnDel.classList.remove('is-confirm');
        btnDel.textContent = '删除';
      };
      btnDel.addEventListener('blur', revertDeleteBtn);
      btnDel.addEventListener('click', async () => {
        if (!btnDel.classList.contains('is-confirm')) {
          btnDel.classList.add('is-confirm');
          btnDel.textContent = '确认删除？';
          activeDeleteReset = revertDeleteBtn;
          clearTimeout(confirmTimer);
          confirmTimer = setTimeout(() => {
            revertDeleteBtn();
            if (activeDeleteReset === revertDeleteBtn) activeDeleteReset = null;
          }, 3500);
          return;
        }
        clearTimeout(confirmTimer);
        if (activeDeleteReset === revertDeleteBtn) activeDeleteReset = null;
        btnDel.disabled = true;
        try {
          const delRes=await fetch(REPORT_API+'/api/reports/'+encodeURIComponent(r.id)+(r.revision==null?'':'?revision='+r.revision),{method:'DELETE'});
          if (!btnDel.isConnected) return;
          if (!delRes.ok) {
            btnDel.classList.remove('is-confirm');
            btnDel.textContent = '删除失败';
            btnDel.disabled = false;
            return;
          }
          if (activeReportJobId === r.id) {
            activeReportCtrl?.abort();
            activeReportCtrl = null;
            activeReportJobId = null;
          }
          exitReportDetail();
          await loadReportList();
        } catch {
          if (!btnDel.isConnected) return;
          btnDel.classList.remove('is-confirm');
          btnDel.textContent = '删除失败';
          btnDel.disabled = false;
        }
      });
      toolbar.append(btnBack, btnDel);
      detail.appendChild(toolbar);
      const note=r.error||r.warnings?.[0]||(['limited','degraded'].includes(r.quality)?'部分参考资料未取得':'');
      if(note){
        const notice=document.createElement('p');notice.className='log-text';notice.setAttribute('role','status');
        notice.textContent=note;detail.appendChild(notice);
      }

      // 高危 / 边界安全提醒横幅（置于标题与直答之前，纯 textContent 防 XSS，无风险时零占位）
      const rawRisk = String(r.riskLevel || r.storyDeck?.riskLevel || '').toLowerCase();
      const rawNotice = String(r.safetyNotice || r.storyDeck?.safetyNotice || '').trim();
      const safetyLevel = rawRisk === 'high' ? 'high' : (rawRisk === 'attention' ? 'attention' : (rawNotice ? 'attention' : ''));
      const safetyText = rawNotice || (safetyLevel === 'high' ? DEFAULT_HIGH_SAFETY_NOTICE : (safetyLevel === 'attention' ? DEFAULT_ATTENTION_SAFETY_NOTICE : ''));
      if (safetyText) {
        const safetyBanner = document.createElement('div');
        safetyBanner.className = `detail-safety-banner is-${safetyLevel || 'attention'}`;
        safetyBanner.setAttribute('role', 'note');
        const safetyTitle = document.createElement('strong');
        safetyTitle.textContent = safetyLevel === 'high' ? '安全优先提醒' : '边界留意提醒';
        const safetyBody = document.createElement('p');
        safetyBody.textContent = safetyText;
        safetyBanner.append(safetyTitle, safetyBody);
        detail.appendChild(safetyBanner);
      }

      // 直答结论与可视化报告入口
      const verdictSec = document.createElement('div');
      verdictSec.className = 'detail-section verdict-card';
      const vh = document.createElement('h3');
      vh.textContent = r.directVerdict ? '直答结论' : '核心脉络总览';
      const modeLabel = r.analysisMode && ANALYSIS_MODE_LABELS[r.analysisMode];
      if (modeLabel) {
        const vHead = document.createElement('div');
        vHead.className = 'verdict-head-row';
        const modeTag = document.createElement('span');
        modeTag.className = 'detail-mode-tag';
        modeTag.textContent = modeLabel;
        vHead.append(vh, modeTag);
        verdictSec.append(vHead);
      } else {
        verdictSec.append(vh);
      }
      const vp = document.createElement('p');
      vp.textContent = r.directVerdict || r.summary || (r.status === 'running' || r.status === 'queued' ? `分析中（${r.progress || 0}%）` : '暂无摘要');
      verdictSec.append(vp);
      if (r.directVerdict && r.summary && r.summary !== r.directVerdict) {
        const vSub = document.createElement('p');
        vSub.className = 'verdict-sub';
        vSub.textContent = r.summary;
        verdictSec.appendChild(vSub);
      }
      if (r.createdAt) {
        const d = new Date(r.createdAt);
        if (!Number.isNaN(d.getTime())) {
          const dNote = document.createElement('p');
          dNote.className = 'detail-date-note';
          dNote.textContent = `生成于 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          verdictSec.appendChild(dNote);
        }
      }
      if (r.status === 'completed' && (r.available?.visual ?? Boolean(r.storyDeck || r.hasVisualHtml))) {
        const btnVisual = document.createElement('a');
        btnVisual.className = 'visual-report-cta';
        btnVisual.href = `${REPORT_API}/api/reports/${encodeURIComponent(r.id)}/visual`;
        btnVisual.target = '_blank';
        btnVisual.rel = 'noopener noreferrer';
        btnVisual.textContent = '打开可视化报告';
        const arrow = document.createElement('span');
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '↗';
        btnVisual.appendChild(arrow);
        verdictSec.appendChild(btnVisual);
      }
      if (r.status === 'completed' && r.markdownReport?.trim()) {
        const quickRow = document.createElement('div');
        quickRow.className = 'verdict-quick-row';
        const btnExport = document.createElement('a');
        btnExport.className = 'verdict-quick-btn';
        btnExport.href = `${REPORT_API}/api/reports/${encodeURIComponent(r.id)}/export?format=md`;
        btnExport.download = `xuzhiyan-report-${r.id}.md`;
        btnExport.textContent = '导出全文';
        const btnCopySum = document.createElement('button');
        btnCopySum.type = 'button';
        btnCopySum.className = 'verdict-quick-btn';
        btnCopySum.textContent = '复制摘要';
        const summaryParts = [];
        if (r.title) summaryParts.push(r.title);
        if (safetyText) summaryParts.push(`安全提醒：${safetyText}`);
        if (r.directVerdict) summaryParts.push(`直答结论：${r.directVerdict}`);
        if (r.summary && r.summary !== r.directVerdict) summaryParts.push(r.summary);
        if (Array.isArray(r.breaches) && r.breaches.length) {
          summaryParts.push('关键脉络：\n' + r.breaches.map(b => `- ${b.title || b.id}${b.rootCause ? `：${b.rootCause}` : ''}`).join('\n'));
        }
        btnCopySum.addEventListener('click', () => copyText(summaryParts.join('\n\n'), btnCopySum, '已复制'));
        quickRow.append(btnExport, btnCopySum);
        verdictSec.appendChild(quickRow);
      }
      detail.appendChild(verdictSec);
      if (r.status === 'running' || r.status === 'queued') {
        watchReportStream(jobId);
      }

      // 可点击的破口列表 -> 点亮全图星链 + 可一键退出聚焦
      if (Array.isArray(r.breaches) && r.breaches.length) {
        const bSec = document.createElement('div');
        bSec.className = 'detail-section';
        const headRow = document.createElement('div');
        headRow.className = 'section-head-row';
        const bh = document.createElement('h3');
        bh.textContent = '关键脉络';
        const btnClearFocus = document.createElement('button');
        btnClearFocus.type = 'button';
        btnClearFocus.className = 'focus-clear-btn';
        btnClearFocus.textContent = '退出聚焦';
        btnClearFocus.hidden = true;
        const resetBreachFocus = () => {
          bSec.querySelectorAll('.breach-card').forEach(el => el.classList.remove('active'));
          btnClearFocus.hidden = true;
          clearGraphHighlights();
          resetCamera();
        };
        btnClearFocus.addEventListener('click', resetBreachFocus);
        headRow.append(bh, btnClearFocus);
        bSec.appendChild(headRow);
        r.breaches.forEach(b => {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'breach-card';
          const titleRow = document.createElement('div');
          titleRow.className = 'breach-title';
          const bt = document.createElement('span');
          bt.textContent = b.title || b.id;
          const bd = document.createElement('span');
          bd.className = 'breach-domain';
          bd.textContent = b.domain || '';
          titleRow.append(bt, bd);
          const desc = document.createElement('div');
          desc.className = 'breach-desc';
          desc.textContent = b.rootCause || b.longTermPattern || b.symptom || '';
          card.append(titleRow, desc);
          card.addEventListener('click', () => {
            const wasActive = card.classList.contains('active');
            if (wasActive) {
              resetBreachFocus();
              return;
            }
            bSec.querySelectorAll('.breach-card').forEach(el => el.classList.remove('active'));
            card.classList.add('active');
            btnClearFocus.hidden = false;
            if (engine) {
              const seeds = Array.isArray(b.seedNodes) && b.seedNodes.length ? b.seedNodes : ['W'];
              engine.traceFromNodes(seeds, 3);
              if (b.domain) engine.focusDomain(b.domain);
              invalidate();
            }
          });
          bSec.appendChild(card);
        });
        detail.appendChild(bSec);
      }

      // 完整解读报告（默认折叠，避免长文顶走底部操作）
      if (r.markdownReport) {
        const mdFold = document.createElement('details');
        mdFold.className = 'detail-section report-md-fold';
        const mh = document.createElement('summary');
        mh.textContent = '完整解读报告';
        const mdBody = document.createElement('div');
        mdBody.className = 'md-body';
        renderSafeMarkdown(mdBody, r.markdownReport);
        mdFold.append(mh, mdBody);
        detail.appendChild(mdFold);
      }

      // 补充新情况
      if (r.status === 'completed' || r.status === 'interrupted' || r.status === 'cancelled' || r.status === 'failed') {
        const details = document.createElement('details');
        details.className = 'append-box';
        const summary = document.createElement('summary');
        summary.textContent = '补充新情况';
        const bodyWrap = document.createElement('div');
        bodyWrap.className = 'append-box-body';
        const input = document.createElement('textarea');
        input.placeholder = '补充新的事实或进展';
        input.rows = 3;
        const btnAppend = document.createElement('button');
        btnAppend.type = 'button';
        btnAppend.className = 'append-submit-btn';
        btnAppend.textContent = '继续分析';
        btnAppend.addEventListener('click', async () => {
          const extraContext = input.value.trim();
          if (!extraContext) return;
          btnAppend.disabled = true;
          try {
            const res = await fetch(`${REPORT_API}/api/reports/${encodeURIComponent(r.id)}/append`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({extraContext,focusQuestions:[],llmConfig:buildPayloadLlmConfig(),
                expectedRevision:r.revision,operationId:pendingMutation('append:'+r.id,[extraContext,r.revision])})
            });
            const ack=await res.json();
            if(!res.ok || !ack.ok)throw new Error(ack.error || '补充未保存');
            activeRevision=ack.revision;
            activity.delete('append:'+r.id);
            input.value = '';
            details.open = false;
            switchDeepTab('new');
            renderProgressCard({ title: '正在结合新情况重析脉络', status: 'queued', progress: 4, stages: [], log: '' });
            watchReportStream(r.id);
          } catch {
            btnAppend.textContent='补充未保存，重试';
          } finally {
            btnAppend.disabled = false;
          }
        });
        bodyWrap.append(input, btnAppend);
        details.append(summary, bodyWrap);
        detail.appendChild(details);
      }

      // 操作与交接
      const copyRow = document.createElement('div');
      copyRow.className = 'copy-row';
      if (r.status === 'running' || r.status === 'queued') {
        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.textContent = '取消分析';
        btnCancel.addEventListener('click', async () => {
          btnCancel.disabled = true;
          try {
            const receipt=await stopJob(r.id,r.revision);
            if(activeReportJobId===r.id){
              activeReportCtrl?.abort();activeReportCtrl=null;activeReportJobId=null;
              terminalCard(receipt);
            }
            await loadReportList();
            if(currentReport?.id===r.id)await openReportDetail(r.id);
          } catch { btnCancel.textContent='取消未确认，重试'; }
          finally {
            btnCancel.disabled = false;
          }
        });
        copyRow.appendChild(btnCancel);
      }
      if (r.status==='completed' && (r.markdownReport || r.aiHandoffJson)) {
        const btnMd = document.createElement('button');
        btnMd.type = 'button';
        btnMd.textContent = '复制完整报告';
        btnMd.addEventListener('click', () => copyText(r.markdownReport || '', btnMd, '已复制'));
        const btnJson = document.createElement('button');
        btnJson.type = 'button';
        btnJson.textContent = '复制交接数据';
        btnJson.addEventListener('click', () => copyText(JSON.stringify(r.aiHandoffJson, null, 2), btnJson, '已复制'));
        if (r.markdownReport) copyRow.append(btnMd);
        if (r.aiHandoffJson) copyRow.append(btnJson);
      }
      if (copyRow.children.length) detail.appendChild(copyRow);

      if (engine && r.graphTrace?.highlightNodeIds?.length) {
        engine.setState({
          highlightNodeIds: r.graphTrace.highlightNodeIds,
          highlightEdges: r.graphTrace.edgePairs || [],
          dimAmbient: 0.56
        });
        if (r.graphTrace.domains?.[0]) engine.focusDomain(r.graphTrace.domains[0]);
        engine.triggerBloom();
        invalidate();
      }
    } catch {
      renderDetailFallback(detail, '载入报告时遇到一点问题，请重试。', jobId);
    }
  }

  // ===== 接口设置浮层（默认官方 / 自由自定义 API） =====
  function setApiStatus(state, text) {
    const el = $('apiTestStatus');
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      el.dataset.state = '';
      return;
    }
    el.hidden = false;
    el.dataset.state = state || '';
    el.textContent = text;
  }

  function setModalProviderTab(provider) {
    const isCustom = provider === 'custom';
    const bOff = $('apiProviderOfficial'), bCus = $('apiProviderCustom');
    const pOff = $('apiOfficialPane'), pCus = $('apiCustomPane');
    if (bOff) { bOff.classList.toggle('active', !isCustom); bOff.setAttribute('aria-selected', String(!isCustom)); }
    if (bCus) { bCus.classList.toggle('active', isCustom); bCus.setAttribute('aria-selected', String(isCustom)); }
    if (pOff) pOff.hidden = isCustom;
    if (pCus) pCus.hidden = !isCustom;
  }

  function fillApiModalForm(cfg) {
    const c = { ...defaultApiConfig(), ...(cfg || {}) };
    setModalProviderTab(c.provider);
    if ($('apiProtocol')) $('apiProtocol').value = c.protocol || 'openai';
    if ($('apiEndpoint')) $('apiEndpoint').value = c.endpoint || '';
    if ($('apiKey')) {
      $('apiKey').value = c.apiKey || '';
      $('apiKey').type = 'password';
    }
    if ($('btnToggleApiKey')) $('btnToggleApiKey').textContent = '显示';
    if ($('apiModel')) $('apiModel').value = c.model || '';
    if ($('apiAuthMode')) $('apiAuthMode').value = c.authMode || 'auto';
    if ($('apiReasoningEffort')) $('apiReasoningEffort').value = c.reasoningEffort || '';
    if ($('apiTemperature')) $('apiTemperature').value = c.temperature ?? '';
    if ($('apiMaxTokens')) $('apiMaxTokens').value = c.maxTokens ?? '';
    if ($('apiCustomHeaders')) {
      $('apiCustomHeaders').value = c.customHeaders && Object.keys(c.customHeaders).length
        ? JSON.stringify(c.customHeaders, null, 2)
        : '';
    }
    if ($('apiExtraBody')) {
      $('apiExtraBody').value = c.extraBody && Object.keys(c.extraBody).length
        ? JSON.stringify(c.extraBody, null, 2)
        : '';
    }
    if ($('apiSystemMode')) $('apiSystemMode').value = c.systemPromptMode === 'replace' ? 'replace' : 'append';
    if ($('apiSystemPrompt')) $('apiSystemPrompt').value = c.systemPrompt || '';
    setApiStatus('', '');
  }

  function parseJsonObjectField(raw, label) {
    const s = String(raw || '').trim();
    if (!s) return {};
    let obj;
    try { obj = JSON.parse(s); } catch {
      throw new Error(`${label} JSON 格式有误`);
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error(`${label}须为 JSON 对象`);
    }
    return obj;
  }

  function readApiModalForm() {
    const isCustom = Boolean($('apiProviderCustom')?.classList.contains('active'));
    if (!isCustom) {
      return { ...defaultApiConfig(), provider: 'official' };
    }
    const customHeaders = parseJsonObjectField($('apiCustomHeaders')?.value, '自定义请求头');
    const extraBody = parseJsonObjectField($('apiExtraBody')?.value, '附加请求参数');
    return {
      provider: 'custom',
      protocol: $('apiProtocol')?.value || 'openai',
      endpoint: ($('apiEndpoint')?.value || '').trim(),
      apiKey: ($('apiKey')?.value || '').trim(),
      model: ($('apiModel')?.value || '').trim(),
      authMode: $('apiAuthMode')?.value || 'auto',
      reasoningEffort: $('apiReasoningEffort')?.value || '',
      temperature: ($('apiTemperature')?.value || '').trim(),
      maxTokens: ($('apiMaxTokens')?.value || '').trim(),
      customHeaders,
      extraBody,
      systemPromptMode: $('apiSystemMode')?.value === 'replace' ? 'replace' : 'append',
      systemPrompt: ($('apiSystemPrompt')?.value || '').trim()
    };
  }

  function openApiModal() {
    const modal = $('apiSettingsModal');
    if (!modal) return;
    lastFocusedBeforeModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    fillApiModalForm(apiConfig);
    modal.hidden = false;
    const focusTarget = apiConfig.provider === 'custom' ? $('apiProviderCustom') : $('apiProviderOfficial');
    (focusTarget || $('btnCloseApiModal'))?.focus?.();
  }

  function closeApiModal() {
    const modal = $('apiSettingsModal');
    if (!modal) return;
    modal.hidden = true;
    setApiStatus('', '');
    const restore = lastFocusedBeforeModal;
    lastFocusedBeforeModal = null;
    if (restore && restore.isConnected) restore.focus?.();
  }

  async function testApiConnection() {
    let draft;
    try {
      draft = readApiModalForm();
    } catch (err) {
      setApiStatus('err', err?.message || '参数格式有误');
      return;
    }
    const mySeq = ++apiTestSeq;
    const btn = $('btnApiTest');
    if (btn) btn.disabled = true;
    setApiStatus('', '连接中…');
    try {
      const res = await fetch(`${REPORT_API}/api/test-llm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ llmConfig: draft })
      });
      const json = await res.json().catch(() => ({}));
      if (mySeq !== apiTestSeq) return;
      if (json && json.ok) {
        setApiStatus('ok', '连接正常');
      } else {
        setApiStatus('err', json?.error ? '连接未成功，请核对地址与凭据' : '连接失败');
      }
    } catch {
      if (mySeq !== apiTestSeq) return;
      setApiStatus('err', '暂时无法连接服务，请稍后重试');
    } finally {
      if (mySeq === apiTestSeq && btn) btn.disabled = false;
    }
  }

  // 事件绑定
  function bindEvents() {
    $('btnApiSettings')?.addEventListener('click', openApiModal);
    $('btnCloseApiModal')?.addEventListener('click', closeApiModal);
    $('apiSettingsModal')?.addEventListener('click', e => {
      if (e.target === $('apiSettingsModal')) closeApiModal();
    });
    $('apiProviderOfficial')?.addEventListener('click', () => { setModalProviderTab('official'); setApiStatus('', ''); });
    $('apiProviderCustom')?.addEventListener('click', () => { setModalProviderTab('custom'); setApiStatus('', ''); });
    $('btnToggleApiKey')?.addEventListener('click', () => {
      const input = $('apiKey');
      const btn = $('btnToggleApiKey');
      if (!input || !btn) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? '隐藏' : '显示';
    });
    $('btnApiTest')?.addEventListener('click', testApiConnection);
    $('btnApiReset')?.addEventListener('click', () => {
      fillApiModalForm(defaultApiConfig());
      setApiStatus('ok', '已重置为官方服务');
    });
    $('btnApiSave')?.addEventListener('click', () => {
      let draft;
      try {
        draft = readApiModalForm();
      } catch (err) {
        setApiStatus('err', err?.message || 'JSON 格式有误');
        return;
      }
      if (!saveApiConfig(draft)) { setApiStatus('err','设置仅本次有效，未能保存'); return; }
      closeApiModal();
    });

    $('wsLiveBtn')?.addEventListener('click', () => switchWorkspace('live'));
    $('wsDeepBtn')?.addEventListener('click', () => switchWorkspace('deep'));
    $('stageChatToggle')?.addEventListener('click', openChat);
    $('btnCloseChat')?.addEventListener('click', closeChat);
    $('deepCloseBtn')?.addEventListener('click', () => { workspace = 'live'; closeChat(); });
    $('btnNewChat')?.addEventListener('click', resetConversation);

    $('spotlightChatMode')?.addEventListener('click', () => setMode(true));
    $('spotlightDeepMode')?.addEventListener('click', () => setMode(false));
    $('chatModeChat')?.addEventListener('click', () => setMode(true));
    $('chatModeDeep')?.addEventListener('click', () => setMode(false));

    const bindInput = (inputId, sendId, allowStop) => {
      const el = $(inputId);
      const btn = $(sendId);
      el?.addEventListener('input', () => { autoGrowTextarea(el); syncSendButtons(); });
      el?.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          sendQuery(el.value);
        }
      });
      btn?.addEventListener('click', () => {
        if (allowStop && activeStreamCtrl) {
          activeStreamCtrl.abort();
          activeStreamCtrl = null;
          syncSendButtons();
          return;
        }
        sendQuery(el?.value || '');
      });
    };
    bindInput('spotlightInput', 'spotlightSend', false);
    bindInput('chatInput', 'chatSendBtn', true);

    $('btnView3D')?.addEventListener('click', () => applyPreset('3d'));
    $('btnViewTop')?.addEventListener('click', () => applyPreset('top'));
    $('btnAutoRotate')?.addEventListener('click', () => setAutoRotate(!autoRotate));
    $('btnZoomIn')?.addEventListener('click', () => zoomBy(1.22));
    $('btnZoomOut')?.addEventListener('click', () => zoomBy(1 / 1.22));
    $('btnResetCam')?.addEventListener('click', resetCamera);

    $('chatMessages')?.addEventListener('scroll', () => {
      const box = $('chatMessages');
      followScroll = box.scrollHeight - box.clientHeight - box.scrollTop < 48;
    }, { passive: true });

    $('deepTabNew')?.addEventListener('click', () => switchDeepTab('new'));
    $('deepTabList')?.addEventListener('click', () => {
      if ($('deepTabList')?.classList.contains('active') && $('deepListPanel')?.classList.contains('is-detail-view')) {
        exitReportDetail();
        return;
      }
      switchDeepTab('list');
    });
    const setAnalysisMode = mode => {
      analysisMode = ANALYSIS_MODE_LABELS[mode] ? mode : 'relationship';
      syncAnalysisModeUI();
    };
    const intentButtons = Array.from(document.querySelectorAll('.intent-pill'));
    intentButtons.forEach((btn, idx) => {
      btn.addEventListener('click', () => setAnalysisMode(btn.dataset.mode));
      btn.addEventListener('keydown', e => {
        let nextIdx = -1;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % intentButtons.length;
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + intentButtons.length) % intentButtons.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = intentButtons.length - 1;
        if (nextIdx < 0) return;
        e.preventDefault();
        const target = intentButtons[nextIdx];
        setAnalysisMode(target.dataset.mode);
        target.focus();
      });
    });

    $('deepDepthQuick')?.addEventListener('click', () => {
      deepDepth = 'quick';
      $('deepDepthQuick')?.classList.add('active');
      $('deepDepthQuick')?.setAttribute('aria-pressed', 'true');
      $('deepDepthDeep')?.classList.remove('active');
      $('deepDepthDeep')?.setAttribute('aria-pressed', 'false');
    });
    $('deepDepthDeep')?.addEventListener('click', () => {
      deepDepth = 'deep';
      $('deepDepthDeep')?.classList.add('active');
      $('deepDepthDeep')?.setAttribute('aria-pressed', 'true');
      $('deepDepthQuick')?.classList.remove('active');
      $('deepDepthQuick')?.setAttribute('aria-pressed', 'false');
    });
    $('deepSubmitBtn')?.addEventListener('click', submitDeepReport);
    $('deepCancelBtn')?.addEventListener('click', cancelActiveReport);

    // 交互：全自由 360° 球面旋转 + 惯性 + Shift/右键平移 + 光标中心缩放 + 点击溯源
    if (canvas) {
      canvas.addEventListener('contextmenu', e => e.preventDefault());
      canvas.addEventListener('pointerdown', e => {
        if ((e.button !== 0 && e.button !== 1 && e.button !== 2) || pointers.size >= 2) return;
        hideTooltip();
        canvas.setPointerCapture?.(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button !== 0 });
        if (pointers.size >= 2) multiTouchActive = true;
        lastClickDown = multiTouchActive ? null : { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button };
        lastDragSample = { dx: 0, dy: 0, t: performance.now(), pan: e.shiftKey || e.button !== 0 };
      });

      canvas.addEventListener('pointermove', e => {
        const prev = pointers.get(e.pointerId);
        if (!prev) {
          if (!pointers.size && e.pointerType !== 'touch') {
            pendingHover = { clientX: e.clientX, clientY: e.clientY };
            schedule();
          }
          return;
        }
        if (pointers.size === 1 && engine) {
          const dx = e.clientX - prev.x;
          const dy = e.clientY - prev.y;
          if (prev.pan && typeof engine.panBy === 'function') {
            engine.panBy(dx, dy);
          } else {
            if (autoRotate) setAutoRotate(false);
            if (typeof engine.rotateBy === 'function') engine.rotateBy(dx, dy);
            else {
              const cam = engine.getCamera();
              engine.setCameraTarget({ yaw: (cam.yaw || 0) + dx * 0.0065, pitch: (cam.pitch || 0) + dy * 0.0045 });
            }
          }
          const sampleNow = performance.now();
          if (lastDragSample && !prev.pan) {
            const dtMs = Math.max(8, sampleNow - lastDragSample.t);
            const vx = dx / dtMs * 16;
            const vy = dy / dtMs * 16;
            lastDragSample = {
              dx: lastDragSample.dx * 0.45 + vx * 0.55,
              dy: lastDragSample.dy * 0.45 + vy * 0.55,
              t: sampleNow,
              pan: false
            };
          } else {
            lastDragSample = { dx, dy, t: sampleNow, pan: prev.pan };
          }
          invalidate();
        } else if (pointers.size === 2 && engine) {
          const entries = Array.from(pointers.entries());
          const other = entries.find(([id]) => id !== e.pointerId)?.[1];
          if (other) {
            const d0 = Math.max(1, Math.hypot(prev.x - other.x, prev.y - other.y));
            const d1 = Math.max(1, Math.hypot(e.clientX - other.x, e.clientY - other.y));
            zoomBy(d1 / d0, (e.clientX + other.x) * 0.5, (e.clientY + other.y) * 0.5);
          }
        }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: prev.pan });
      });

      const onPointerUp = e => {
        if (!pointers.delete(e.pointerId)) return;
        const isCleanUp = e.type === 'pointerup';
        const now = performance.now();
        if (isCleanUp && !multiTouchActive && pointers.size === 0 && lastClickDown && lastClickDown.button === 0 && Math.hypot(e.clientX - lastClickDown.x, e.clientY - lastClickDown.y) < 5 && now - lastClickDown.t < 320 && engine) {
          const hit = engine.hitTest(e.clientX, e.clientY);
          if (hit) {
            engine.traceFromNodes([hit.id], 2);
            showTooltip(e.clientX, e.clientY);
            invalidate();
          } else {
            // 点击空白处：依次退出高亮 -> 恢复整体视角（对话内容保留，右上角随时可展开）
            hideTooltip();
            const st = engine.getStats();
            const cam = engine.getCamera();
            const hasHighlight = (st.activeHighlightCount > 0 || st.activeEdgeCount > 0 || Boolean(document.querySelector('.breach-card.active')));
            const movedView = Math.abs(cam.panX || 0) > 20 || Math.abs(cam.panY || 0) > 20 || Math.abs((cam.zoom || 1) - 1) > 0.15;
            const notPanorama = cam.preset !== '3d' || movedView;
            if (hasHighlight) {
              clearGraphHighlights();
              if (notPanorama) resetCamera();
            } else if (viewMode === 'chat' || viewMode === 'deep') {
              closeChat();
              resetCamera();
            } else {
              resetCamera();
            }
          }
        } else if (isCleanUp && !multiTouchActive && lastDragSample && !lastDragSample.pan && now - lastDragSample.t < 90 && engine && (lastDragSample.dx || lastDragSample.dy)) {
          engine.impulse(lastDragSample.dx * 0.055, lastDragSample.dy * 0.055);
        }
        if (pointers.size === 0) multiTouchActive = false;
        lastClickDown = null;
        lastDragSample = null;
        invalidate();
      };
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(t, onPointerUp);
      canvas.addEventListener('dblclick', e => {
        if (!engine) return;
        const hit = engine.hitTest(e.clientX, e.clientY);
        if (!hit) {
          clearGraphHighlights();
          if (viewMode === 'chat' || viewMode === 'deep') closeChat();
          resetCamera();
        }
      });
      canvas.addEventListener('pointerleave', hideTooltip);
      window.addEventListener('blur', () => {
        pointers.clear();
        lastClickDown = null;
        lastDragSample = null;
        hideTooltip();
      });
      document.addEventListener('keydown', e => {
        const apiModal = $('apiSettingsModal');
        if (e.key === 'Tab' && apiModal && !apiModal.hidden) {
          const focusables = Array.from(apiModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'))
            .filter(el => el.offsetParent !== null);
          if (focusables.length) {
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
          return;
        }
        if (e.key !== 'Escape') return;
        if (apiModal && !apiModal.hidden) { closeApiModal(); return; }
        const activeTag = document.activeElement?.tagName;
        if (activeTag === 'TEXTAREA' || activeTag === 'INPUT') {
          document.activeElement.blur?.();
          return;
        }
        if (tooltip && !tooltip.hidden) { hideTooltip(); return; }
        const st = engine?.getStats?.();
        if ((st && (st.activeHighlightCount > 0 || st.activeEdgeCount > 0)) || document.querySelector('.breach-card.active')) {
          clearGraphHighlights();
          resetCamera();
          return;
        }
        if (viewMode === 'chat' || viewMode === 'deep') {
          closeChat();
          return;
        }
        resetCamera();
      });
      canvas.addEventListener('wheel', e => {
        e.preventDefault();
        const delta = Math.max(-160, Math.min(160, e.deltaY * (e.deltaMode ? 16 : 1)));
        zoomBy(Math.exp(-delta * 0.0016), e.clientX, e.clientY);
      }, { passive: false });
      canvas.addEventListener('keydown', e => {
        if (!engine) return;
        if (typeof engine.rotateBy === 'function') {
          if (e.key === 'ArrowLeft') engine.rotateBy(-24, 0);
          else if (e.key === 'ArrowRight') engine.rotateBy(24, 0);
          else if (e.key === 'ArrowUp') engine.rotateBy(0, -20);
          else if (e.key === 'ArrowDown') engine.rotateBy(0, 20);
          else if (e.key === '+' || e.key === '=') zoomBy(1.16);
          else if (e.key === '-') zoomBy(1 / 1.16);
          else if (e.key === 'Home' || e.key === '0') resetCamera();
          else return;
        }
        e.preventDefault();
        invalidate();
      });
    }

    document.addEventListener('visibilitychange', () => {
      prevTime = null;
      if (document.hidden) {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = null;
        pointers.clear();
        hideTooltip();
      } else {
        markResize();
      }
    });
    window.addEventListener('resize', markResize);
    if (window.ResizeObserver && stageViewport) {
      resizeObs = new window.ResizeObserver(markResize);
      resizeObs.observe(stageViewport);
    }
    motionMedia.addEventListener?.('change', () => setAutoRotate(!motionMedia.matches));
    window.addEventListener('pagehide', e => {
      if (e && e.persisted) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        pointers.clear();
        hideTooltip();
        return;
      }
      cleanupResources();
    });
  }

  function cleanupResources() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (layoutResizeTimer) {
      clearTimeout(layoutResizeTimer);
      layoutResizeTimer = null;
    }
    try { activeStreamCtrl?.abort(); } catch {}
    try { activeReportCtrl?.abort(); } catch {}
    activeStreamCtrl = null;
    activeReportCtrl = null;
    activeReportJobId = null;
    resizeObs?.disconnect?.();
    resizeObs = null;
    engine?.dispose?.();
  }

  window.XzyGraphController = {
    sendQuery,
    setMode,
    switchWorkspace,
    resetConversation,
    openChat,
    closeChat,
    connectSSE,
    destroy: cleanupResources,
    getApiConfig: () => ({ ...apiConfig }),
    setApiConfig: cfg => saveApiConfig(cfg),
    engine,
    getState: () => ({
      mode: viewMode,
      workspace,
      chatMode,
      analysisMode,
      sessionSummary,
      history: history.slice(),
      apiBase: API_BASE,
      reportApi: REPORT_API,
      provider: apiConfig.provider
    })
  };

  bindEvents();
  syncAnalysisModeUI();
  syncApiButtonIndicator();
  syncModeButtons();
  setAutoRotate(autoRotate);
  applyLayoutClasses();
  syncSendButtons();
  checkLiveHealth();

  // 支持 URL 深链直达某个深度分析报告（如 MCP 返回的 webUrl）
  try {
    const sp = new URLSearchParams(window.location.search || '');
    if (sp.get('view') === 'deep') {
      const rid = sp.get('report');
      if (rid) {
        switchWorkspace('deep', { skipProbe: true });
        switchDeepTab('list', { skipLoad: true });
        checkReportService({ skipListLoad: true }).then(async online => {
          if (online) {
            await Promise.all([loadReportList(), openReportDetail(rid)]);
          } else {
            await openReportDetail(rid);
          }
        });
      } else {
        switchWorkspace('deep');
      }
    }
  } catch {}
})();
