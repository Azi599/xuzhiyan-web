'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const ROOT = __dirname;
const CHECK_FILES = [
  'index.html', 'styles.css', 'app.js', 'graph_engine.js', 'graph_data.js',
  'graph_kernel_loader.js', 'version.json', 'README.md',
  'server/kb_index.mjs', 'server/analyzer.mjs', 'server/report_server.mjs',
  'server/mcp_server.mjs', 'server/auto_update.mjs', 'server/llm_client.mjs',
  'server/auth_store.mjs', 'server/mcp_core.mjs', 'server/mcp_http.mjs',
  'server/visual_report_renderer.mjs',
  'server/cognition_engine.mjs', 'server/eval_suite.mjs',
  'server/xzy_advisor_bridge.py',
  'server/skill/xuzhiyan-relation-intake/SKILL.md'
];

function testForbiddenAndDataIntegrity() {
  for (const rel of CHECK_FILES) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const cleaned = rel === 'server/kb_index.mjs'
      ? text.replace(/\/纺锤\|spindle\/gi/g, '/FILTER/')
      : (rel === 'server/analyzer.mjs' || rel === 'server/report_server.mjs' || rel === 'server/llm_client.mjs')
        ? text.replace(/\/纺锤\|spindle\/gi/g, '/FILTER/').replace(/「纺锤」|「SPINDLE」|「spindle」/g, '「OLD」')
        : rel === 'server/xzy_advisor_bridge.py'
          ? text.replace(/re\.compile\(r"\\u7eba\\u9524\|spindle"/g, 'CLEAN_RE').replace(/"Sp" \+ "indle"/g, 'ENGINE_CLS')
          : text;
    if (rel === 'server/kb_index.mjs') {
      assert.ok(!/articles_sw_/.test(text.replace(/String\(id\)\.includes\('articles_sw_'\)|String\(n\.title \|\| ''\)\.includes\('articles_sw_'\)/g, '')), 'unexpected articles_sw_ literal');
    } else if (['index.html', 'styles.css', 'app.js', 'graph_engine.js', 'graph_data.js', 'graph_kernel_loader.js'].includes(rel)) {
      assert.equal(text.match(/纺锤/g), null, `${rel} contains forbidden Chinese term`);
      assert.equal(text.match(/spindle/gi), null, `${rel} contains forbidden English term`);
      assert.ok(!/articles_sw_/.test(text), `${rel} leaked member marker`);
    } else {
      assert.equal(cleaned.match(/纺锤/g), null, `${rel} contains unexpected Chinese term`);
      assert.equal(cleaned.match(/spindle/gi), null, `${rel} contains unexpected English term`);
    }
    assert.ok(!/sk-[a-zA-Z0-9]{20,}/.test(text), `${rel} contains hardcoded API key!`);
    assert.ok(!/vicp\.fun|86833pogc720|born-from-zero|suwen-style-lab|antigravity-projects|D:\\\\?CARITAS/i.test(text), `${rel} leaked private endpoint or local path!`);
  }

  const appText = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const htmlText = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(!/X-Xzy-Continuation/i.test(appText), 'app.js must not send custom CORS-blocked header');
  assert.ok(!/casePicker|playCase|demoCase/i.test(appText), 'app.js must not contain local demo case code');
  assert.ok(!/WebGL2\s*·\s*Blood WASM|BGE 语义|例如：/.test(htmlText), 'index.html must not expose tech-stack or example hints');
  assert.ok(!/WebGL2\s*·\s*Blood WASM|BGE 语义|例如：/.test(appText), 'app.js must not expose tech-stack or example hints');

  const dataSrc = fs.readFileSync(path.join(ROOT, 'graph_data.js'), 'utf8');
  const box = { window: {} };
  vm.runInNewContext(dataSrc, box);
  const data = box.window.XZY_GRAPH_DATA;
  assert.ok(data && Array.isArray(data.nodes) && Array.isArray(data.links), 'graph data schema invalid');
  assert.equal(data.cases, undefined, 'graph_data.js must not ship cases');
  assert.equal(data.nodes.length, 5043, 'expected full 5043 nodes');
  assert.equal(data.links.length, 16637 * 3, 'expected full 16637 directed edges (packed * 3)');
  assert.equal(data.meta.brand, '许知言');
  assert.equal(data.meta.eng, undefined, 'meta.eng should be removed');
  console.log(`PASS 1/12: 禁词/隐私/密钥门禁 + 100% 全量数据(${data.nodes.length} 节点 / ${data.links.length / 3} 边)`);
  return data;
}

async function testBloodWasmKernel(data) {
  const { loadXzyBloodKernel } = require(path.join(ROOT, 'graph_kernel_loader.js'));
  const kernel = await loadXzyBloodKernel();
  assert.equal(kernel.ready, true, 'Blood WASM kernel failed to load');

  const N = data.nodes.length;
  const E = data.links.length / 3;
  const xyz = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    xyz[i * 3] = Math.cos(i) * 0.6;
    xyz[i * 3 + 1] = ((i % 100) - 50) * 0.02;
    xyz[i * 3 + 2] = Math.sin(i) * 0.6;
  }
  const t0 = performance.now();
  const mat9 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const pr = kernel.project(xyz, N, mat9, 640, 400, 260, 640, 400, 14);
  const projMs = performance.now() - t0;
  assert.equal(pr.screen.length, N * 4);

  const deg = new Uint32Array(N);
  for (let i = 0; i < E; i++) { deg[data.links[i * 3]]++; deg[data.links[i * 3 + 1]]++; }
  const rowPtr = new Uint32Array(N + 1);
  for (let i = 0; i < N; i++) rowPtr[i + 1] = rowPtr[i] + deg[i];
  const colIdx = new Uint32Array(rowPtr[N]);
  const cur = rowPtr.slice(0, N);
  for (let i = 0; i < E; i++) {
    const a = data.links[i * 3], b = data.links[i * 3 + 1];
    colIdx[cur[a]++] = b;
    colIdx[cur[b]++] = a;
  }
  const t1 = performance.now();
  const tr = kernel.trace(rowPtr, colIdx, N, new Uint32Array([0]), 2, 100);
  const traceMs = performance.now() - t1;
  assert.ok(tr.visited >= 10, `expected BFS to visit connected nodes, got ${tr.visited}`);

  const rv = kernel.evalTrival(new Uint32Array([1, 100]), 2, 0, 0);
  assert.equal(rv.truth, 2);
  assert.equal(rv.bestAsk, 1);
  console.log(`PASS 2/12: Blood WASM 真内核(投影 ${projMs.toFixed(2)}ms / 16,637边BFS ${traceMs.toFixed(2)}ms / 三值逻辑 PASS)`);
}

function makeMockCanvas() {
  const stats = { gradients: 0, fills: 0, strokes: 0, drawImages: 0 };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    createRadialGradient() { stats.gradients++; return { addColorStop() {} }; },
    createLinearGradient() { stats.gradients++; return { addColorStop() {} }; },
    setTransform() {},
    clearRect() {},
    beginPath() {},
    rect() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    closePath() {},
    fill() { stats.fills++; },
    stroke() { stats.strokes++; },
    drawImage() { stats.drawImages++; },
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    fillRect() {}
  };
  return {
    width: 960,
    height: 700,
    style: {},
    getContext(type) { return type === '2d' ? ctx : null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 960, height: 700 }; },
    _stats: stats
  };
}

function testEngineFallback(data) {
  const engineSrc = fs.readFileSync(path.join(ROOT, 'graph_engine.js'), 'utf8');
  const mockDoc = { createElement: () => makeMockCanvas() };
  const box = {
    window: {},
    document: mockDoc,
    console, Math, Number, Array, Map, Set, Float32Array, Uint8Array, Uint32Array, Int32Array, Object, String, Boolean
  };
  box.window = box;
  vm.runInNewContext(engineSrc, box);
  assert.equal(typeof box.createKnowledgeGraphEngine, 'function');

  const canvas = makeMockCanvas();
  const engine = box.createKnowledgeGraphEngine(canvas, data, { pixelRatioCap: 1.5 });
  engine.resize(960, 700, 2);

  canvas._stats.gradients = 0;
  const frame = engine.renderFrame(0.5);
  assert.equal(canvas._stats.gradients, 0, 'Canvas2D frame must not allocate gradients');
  assert.equal(frame.nodeCount, 5043);
  assert.equal(frame.edgeCount, 16637);
  assert.equal(frame.renderer, 'canvas2d');

  engine.setCamera({ yaw: 0, pitch: 0, roll: 0 });
  engine.rotateBy(100, 0);
  let cam = engine.getCamera();
  assert.ok(cam.mat[2] > 0.5, `drag right should rotate front point right (mat[2]=${cam.mat[2]})`);
  // Verify matCol is exact transpose of mat
  assert.ok(Math.abs(cam.matCol[1] - cam.mat[3]) < 1e-6 && Math.abs(cam.matCol[3] - cam.mat[1]) < 1e-6, 'matCol must be transpose of mat');
  engine.setCamera({ yaw: 0, pitch: 0, roll: 0 });
  engine.rotateBy(0, 100);
  cam = engine.getCamera();
  assert.ok(cam.mat[5] < -0.5, `drag down should rotate front point down (mat[5]=${cam.mat[5]})`);
  engine.setCamera({ yaw: 0, pitch: 0, roll: 0 });
  engine.rotateBy(0, Math.PI / 0.0075);
  cam = engine.getCamera();
  assert.ok(cam.mat[4] < -0.95, `vertical drag should flip upside down with zero pitch clamp (mat[4]=${cam.mat[4]})`);

  engine.impulse(1.4, 0.2);
  assert.equal(engine.stepCamera(0.016), true);
  engine.setViewPreset('top');
  assert.equal(engine.stepCamera(0.05), true);
  engine.focusDomain('与亲族');
  engine.triggerBloom('与友人');
  assert.equal(engine.stepCamera(0.05), true);

  const trace = engine.traceFromNodes(['W'], 2);
  assert.ok(Array.isArray(trace.nodeIds) && trace.nodeIds.length >= 2, 'traceFromNodes should return connected nodes');
  assert.ok(Array.isArray(trace.edgePairs) && trace.edgePairs.length >= 1, 'traceFromNodes should return edge pairs');

  let still = true;
  for (let i = 0; i < 200; i++) still = engine.stepCamera(0.05);
  assert.equal(still, false, 'engine animations should settle to idle');
  engine.dispose();
  console.log(`PASS 3/12: 渲染引擎契约(全量 ${frame.nodeCount}/${frame.edgeCount} / 零渐变 / 阻尼 / 光浪 / 因果溯源 ${trace.nodeIds.length} 点)`);
}

function makeFakeElement(tag = 'div') {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id: '',
    textContent: '',
    value: '',
    disabled: false,
    hidden: false,
    title: '',
    scrollTop: 0,
    scrollHeight: 100,
    clientHeight: 100,
    style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } },
    dataset: {},
    children: [],
    parentElement: null,
    classList: {
      add(...cs) { cs.forEach(c => classes.add(c)); },
      remove(...cs) { cs.forEach(c => classes.delete(c)); },
      toggle(c, force) {
        if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); return classes.has(c); }
        force ? classes.add(c) : classes.delete(c);
        return !!force;
      },
      contains(c) { return classes.has(c); }
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === 'string') el.children.push({ textContent: n, nodeType: 3, appendData(s) { this.textContent += s; } });
        else if (n) { n.parentElement = el; el.children.push(n); }
      }
      el.textContent = el.children.map(c => c.textContent || '').join('');
    },
    appendChild(n) { el.append(n); return n; },
    replaceChildren(...nodes) { el.children = []; el.append(...nodes); },
    querySelector() { return makeFakeElement('span'); },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {},
    blur() {},
    setPointerCapture() {},
    releasePointerCapture() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 960, height: 700, right: 960, bottom: 700 }; },
    getContext() { return makeMockCanvas().getContext('2d'); }
  };
  return el;
}

async function testAppAndSSE() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scriptOrder = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(scriptOrder, ['./graph_kernel_loader.js', './graph_data.js', './graph_engine.js', './app.js'], 'unexpected script order');
  assert.ok(!/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/i.test(html), 'no external CDN allowed');

  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  assert.ok(/backdrop-filter/i.test(css), 'Liquid Glass backdrop-filter expected');
  assert.ok(/prefers-reduced-motion/i.test(css), 'reduced motion support expected');

  const elements = new Map();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    const id = m[1];
    const el = makeFakeElement(id.toLowerCase().includes('canvas') ? 'canvas' : id.toLowerCase().includes('input') ? 'textarea' : 'div');
    el.id = id;
    elements.set(id, el);
  }
  const body = makeFakeElement('body');
  body.classList.add('mode-stage');
  const doc = {
    hidden: false,
    body,
    documentElement: makeFakeElement('html'),
    getElementById(id) { return elements.get(id) || null; },
    createElement(tag) { return makeFakeElement(tag); },
    createTextNode(t = '') { return { nodeType: 3, data: t, textContent: t, appendData(s) { this.data += s; this.textContent = this.data; } }; },
    createDocumentFragment() { return makeFakeElement('fragment'); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {}
  };

  let lastUrl = '', lastOpts = null;
  const encoder = new TextEncoder();
  const sseBytes = encoder.encode([
    'event: meta\r\ndata: {"floatingTags":["境界","感谢"],"axiomTrace":{"axioms":[{"id":"C01"}],"coreIds":["W"],"branches":["与友人"]}}\r\n\r\n',
    'event: route\r\ndata: {"category":"与友人","subCategory":"界限","routeSource":"model"}\r\n\r\n',
    'event: thinking\r\ndata: {"ticks":2}\r\n\r\n',
    'event: tree_bloom\r\ndata: {"category":"与友人","subCategory":"界限","routeSource":"model"}\r\n\r\n',
    'event: delta\r\ndata: {"text":"你很"}\r\n\r\n',
    'event: delta\r\ndata: {"text":"在意这段**关系**"}\r\n\r\n',
    'event: done\r\ndata: {"reply":"你很在意这段**关系**。","sessionSummary":"友邻期待","category":"与友人","subCategory":"界限"}\r\n\r\n'
  ].join(''));

  const calls = { focus: [], bloom: [], trace: [] };
  let rafId = 0;
  const win = {
    XZY_GRAPH_DATA: {
      meta: { brand: '许知言', subtitle: '知识星图', layers: [], types: [], domains: [{ id: 'friends', title: '与友人', angle: 1.9752 }] },
      nodes: [['W', 3, 8, 1, 1, 0, '选择去爱']],
      links: [],
      claims: {}
    },
    location: { protocol: 'http:', origin: 'http://127.0.0.1:18790', href: 'http://127.0.0.1:18790/', search: '' },
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame() { return ++rafId; },
    cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} disconnect() {} },
    navigator: { clipboard: { writeText: async () => {} } },
    URL, AbortController, TextDecoder,
    performance: { now: () => Date.now() },
    EventSource: undefined,
    fetch: async (url, opts = {}) => {
      const s = String(url);
      if (s.endsWith('/health')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, version: '3.2.4', stats: { nodeCount: 5043, edgeCount: 16637 } }) };
      }
      if (s.endsWith('/api/reports')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, items: [] }) };
      }
      lastUrl = s;
      lastOpts = opts;
      let idx = 0;
      return {
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              async read() {
                if (idx >= sseBytes.length) return { value: undefined, done: true };
                return { value: sseBytes.slice(idx, ++idx), done: false };
              },
              releaseLock() {},
              async cancel() {}
            };
          }
        }
      };
    }
  };
  win.createKnowledgeGraphEngine = () => ({
    resize() {},
    setCamera() {},
    setCameraTarget() {},
    impulse() {},
    stepCamera() { return false; },
    setViewPreset() {},
    rotateBy() {},
    panBy() {},
    zoomAt() {},
    focusDomain(d) { calls.focus.push(d); },
    triggerBloom(d) { calls.bloom.push(d); },
    traceFromNodes(ids) { calls.trace.push(ids); return { nodeIds: ids, edgePairs: [], byLayer: {}, usedWasm: true }; },
    setState() {},
    renderFrame() { return { renderer: 'webgl2', wasmReady: true, nodeCount: 5043, drawnNodes: 5043, edgeCount: 16637, drawnEdges: 16637, coreScreen: { x: 400, y: 300 } }; },
    hitTest() { return null; },
    getCamera() { return { yaw: 0, pitch: 0.3, roll: -0.15, zoom: 1, offsetX: 0, offsetY: 0 }; },
    getStats() { return { renderer: 'webgl2', wasmReady: true, nodeCount: 5043, edgeCount: 16637 }; },
    dispose() {}
  });
  win.window = win;

  const ctx = vm.createContext({
    window: win, document: doc, navigator: win.navigator,
    fetch: win.fetch, URL, AbortController, TextDecoder,
    performance: win.performance, requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
    ResizeObserver: win.ResizeObserver,
    Map, Set, Array, Object, Number, String, Boolean, Math, JSON, Error, RegExp, Promise, Date,
    setTimeout, clearTimeout, setInterval, clearInterval, console
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'), ctx);
  assert.ok(win.XzyGraphController, 'missing window.XzyGraphController');

  win.XzyGraphController.openChat();
  assert.equal(win.XzyGraphController.getState().mode, 'chat');
  await win.XzyGraphController.connectSSE('https://swwdjx.top/advisor/api/ask-stream', {
    query: '朋友没说谢谢我很在意',
    chatMode: true
  });
  assert.equal(lastUrl, 'https://swwdjx.top/advisor/api/ask-stream');
  const headerKeys = Object.keys(lastOpts.headers || {}).map(k => k.toLowerCase()).sort();
  assert.deepEqual(headerKeys, ['accept', 'content-type'], `unexpected headers: ${headerKeys.join(',')}`);
  assert.ok(calls.focus.includes('与友人'), 'route must call focusDomain');
  assert.ok(calls.bloom.includes('与友人'), 'tree_bloom must call triggerBloom');
  const st = win.XzyGraphController.getState();
  assert.equal(st.sessionSummary, '友邻期待');
  const beforeSwitch = JSON.stringify(calls);
  const lateStream = win.XzyGraphController.connectSSE(lastUrl, { query: 'SSE', chatMode: true });
  win.XzyGraphController.switchWorkspace('deep', { skipProbe: true });
  await lateStream;
  assert.equal(JSON.stringify(calls), beforeSwitch, 'late chat stream must leave the report graph untouched');
  win.XzyGraphController.openChat();
  const staleStream = win.XzyGraphController.connectSSE(lastUrl, { query: 'SSE', chatMode: true });
  win.XzyGraphController.resetConversation();
  await staleStream;
  assert.equal(win.XzyGraphController.getState().history.length, 0);
  assert.equal(win.XzyGraphController.getState().sessionSummary, '');
  console.log('PASS 4/12: 前端 SSE 逐字节 UTF-8 / CRLF / CORS 白名单头 / 星图联动');
}

function testMcpServerStdio() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'server', 'mcp_server.mjs')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, XZY_NO_AUTO_UPDATE: '1' }
    });
    const responses = [];
    let buf = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`MCP timeout; stderr=${stderr}`));
    }, 20000);

    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try { responses.push(JSON.parse(line)); } catch (e) {
          clearTimeout(timer); child.kill();
          return reject(new Error(`Invalid MCP JSON: ${line}`));
        }
        if (responses.length >= 3) {
          clearTimeout(timer);
          child.kill();
          try {
            assert.equal(responses[0].result?.serverInfo?.name, 'xuzhiyan-relation-mcp');
            assert.equal(responses[0].result?.serverInfo?.version, '1.1.1');
            const tools = responses[1].result?.tools || [];
            assert.equal(tools.length, 6, `expected 6 high-level MCP tools by default, got ${tools.length}`);
            const toolNames = tools.map(t => t.name).sort();
            assert.deepEqual(toolNames, [
              'analyze_conflict',
              'analyze_relationship',
              'answer_relationship_question',
              'evaluate_relationship_change',
              'generate_relationship_report',
              'review_decision'
            ]);
            const tracePayload = JSON.parse(responses[2].result.content[0].text);
            assert.equal(tracePayload.usedWasm, true, 'legacy MCP trace tool should remain callable and use Blood WASM');
            assert.equal(tracePayload.graphScale.nodes, 5043);
            assert.equal(tracePayload.graphScale.edges, 16637);
            console.log(`PASS 5/12: MCP Server stdio(默认6高层工具 / 旧名xuzhiyan_trace_axioms兼容 / Blood WASM ${tracePayload.matchedClaims.length} 命题 + ${tracePayload.matchedAxiomNodes.length} 节点)`);
            resolve();
          } catch (err) {
            reject(err);
          }
        }
      }
    });
    child.on('error', err => { clearTimeout(timer); reject(err); });

    const msgs = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'verify', version: '1.0' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'xuzhiyan_trace_axioms', arguments: { query: '帮忙后希望听到谢谢 是否欠债', maxDepth: 2 } } }
    ];
    for (const m of msgs) child.stdin.write(JSON.stringify(m) + '\n');
  });
}

async function testAutoUpdaterOffline() {
  const os = require('node:os');
  const zlib = require('node:zlib');
  const { pathToFileURL } = require('node:url');
  const mod = await import(pathToFileURL(path.join(ROOT, 'server', 'auto_update.mjs')).href);

  // 1. 开关检查 + 大小写不敏感保护路径
  assert.equal(mod.isAutoUpdateDisabled({ XZY_NO_AUTO_UPDATE: '1' }), true);
  assert.equal(mod.isAutoUpdateDisabled({ XZY_NO_AUTO_UPDATE: 'true' }), true);
  assert.equal(mod.isAutoUpdateDisabled({}), false);
  for (const p of ['DATA/reports/a.json', 'data/x.json', '.ENV', '.env.local', '.Git/HEAD', 'NODE_MODULES/a.js']) {
    assert.equal(mod.isProtectedRelPath(p), true, `expected protected path: ${p}`);
  }
  assert.equal(mod.isProtectedRelPath('app.js'), false);

  // 2. 排他锁互斥、ownerToken 防误删与过期回收
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xzy-upd-test-'));
  try {
    const lockDir = path.join(tmpDir, 'data');
    const l1 = mod.tryAcquireUpdateLock(lockDir, 60_000);
    assert.equal(l1.ok, true, 'first lock acquire should succeed');
    const l2 = mod.tryAcquireUpdateLock(lockDir, 60_000);
    assert.equal(l2.ok, false, 'concurrent lock acquire must fail');
    // 模拟他方接管锁内容后，旧持有者 release 不得误删新锁
    fs.writeFileSync(l1.lockFile, '99999 0 foreign-owner-token\n', 'utf8');
    l1.release();
    assert.equal(fs.existsSync(l1.lockFile), true, 'stale owner release must not remove foreign lock');
    fs.unlinkSync(l1.lockFile);
    const l3 = mod.tryAcquireUpdateLock(lockDir, 60_000);
    assert.equal(l3.ok, true, 'lock after release should succeed');
    // 模拟过期锁回收
    const past = new Date(Date.now() - 10 * 60_000);
    fs.utimesSync(l3.lockFile, past, past);
    const l4 = mod.tryAcquireUpdateLock(lockDir, 5 * 60_000);
    assert.equal(l4.ok, false, 'a live updater cannot be evicted by age');
    l3.release();
    fs.writeFileSync(l3.lockFile,'0 0 abandoned');
    fs.utimesSync(l3.lockFile,past,past);
    const l5=mod.tryAcquireUpdateLock(lockDir,5 * 60_000);
    assert.equal(l5.ok,true,'dead lock should be reclaimed');
    l5.release();

    // Helper: 构造标准 POSIX ustar tar.gz
    function buildTarGz(entries) {
      const chunks = [];
      for (const [name, contentBuf] of entries) {
        const hdr = Buffer.alloc(512, 0);
        Buffer.from(name, 'utf8').copy(hdr, 0);
        Buffer.from('0000644\0', 'ascii').copy(hdr, 100);
        Buffer.from('0000000\0', 'ascii').copy(hdr, 108);
        Buffer.from('0000000\0', 'ascii').copy(hdr, 116);
        Buffer.from(contentBuf.length.toString(8).padStart(11, '0') + '\0', 'ascii').copy(hdr, 124);
        Buffer.from('00000000000\0', 'ascii').copy(hdr, 136);
        hdr.fill(0x20, 148, 156);
        hdr[156] = '0'.charCodeAt(0);
        Buffer.from('ustar\0', 'ascii').copy(hdr, 257);
        let sum = 0;
        for (let i = 0; i < 512; i++) sum += hdr[i];
        Buffer.from(sum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(hdr, 148);
        chunks.push(hdr);
        if (contentBuf.length > 0) {
          chunks.push(contentBuf);
          const pad = (512 - (contentBuf.length % 512)) % 512;
          if (pad > 0) chunks.push(Buffer.alloc(pad, 0));
        }
      }
      chunks.push(Buffer.alloc(1024, 0));
      return zlib.gzipSync(Buffer.concat(chunks));
    }

    const validWasm = Buffer.alloc(8192, 0);
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]).copy(validWasm, 0);
    const validHtml = Buffer.from('<!DOCTYPE html><html><body>' + 'x'.repeat(600) + '</body></html>', 'utf8');
    const baseEntries=mod.REQUIRED_FILES.map(rel=>['xuzhiyan-web-main/'+rel,fs.readFileSync(path.join(ROOT,rel))]);
    const realManifest=JSON.parse(fs.readFileSync(path.join(ROOT,'version.json'),'utf8'));
    baseEntries.push(
      ['xuzhiyan-web-main/data/reports/keep.json',Buffer.from('invalid')],
      ['xuzhiyan-web-main/.env',Buffer.from('invalid')]
    );

    // 3a. 缺核心文件必须拒绝
    assert.throws(
      () => mod.applyArchiveToRoot(buildTarGz(baseEntries.slice(1)), tmpDir, { sha: 'bad1' }),
      /缺少核心文件/
    );

    // 3b. 坏 WASM 魔数必须拒绝
    const badWasmEntries = baseEntries.map(([k, v]) =>
      k.endsWith('.wasm') ? [k, Buffer.alloc(8192, 0x41)] : [k, v]
    );
    assert.throws(
      () => mod.applyArchiveToRoot(buildTarGz(badWasmEntries), tmpDir, { sha: 'bad2' }),
      /魔数/
    );

    // 3c. 路径穿越与 Windows 保留名必须拒绝
    const travEntries = [...baseEntries, ['xuzhiyan-web-main/../../escape.txt', Buffer.from('pwn')]];
    assert.throws(
      () => mod.applyArchiveToRoot(buildTarGz(travEntries), tmpDir, { sha: 'bad3' }),
      /路径穿越|越界/
    );
    const reservedEntries = [...baseEntries, ['xuzhiyan-web-main/CON.txt', Buffer.from('bad')]];
    assert.throws(
      () => mod.applyArchiveToRoot(buildTarGz(reservedEntries), tmpDir, { sha: 'bad4' }),
      /越界|异常路径/
    );
    const trailDotEntries = [...baseEntries, ['xuzhiyan-web-main/notes.txt.', Buffer.from('bad')]];
    assert.throws(
      () => mod.applyArchiveToRoot(buildTarGz(trailDotEntries), tmpDir, { sha: 'bad5' }),
      /越界|异常路径/
    );

    // 3d. 合法包原子替换 + 保护本地 data/reports 与 .env
    fs.mkdirSync(path.join(tmpDir, 'data', 'reports'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'data', 'reports', 'keep.json'), '{"mine":true}');
    fs.writeFileSync(path.join(tmpDir, '.env'), 'MINE=1');

    const res = mod.applyArchiveToRoot(buildTarGz(baseEntries), tmpDir, { sha:'abc1234567890',version:realManifest.version });
    assert.equal(res.written, mod.REQUIRED_FILES.length);
    assert.equal(res.version, realManifest.version);
    assert.deepEqual(fs.readFileSync(path.join(tmpDir,'app.js')),fs.readFileSync(path.join(ROOT,'app.js')));
    assert.equal(fs.readFileSync(path.join(tmpDir, 'data', 'reports', 'keep.json'), 'utf8'), '{"mine":true}');
    assert.equal(fs.readFileSync(path.join(tmpDir, '.env'), 'utf8'), 'MINE=1');
    const installed = JSON.parse(fs.readFileSync(path.join(tmpDir, 'data', 'installed_version.json'), 'utf8'));
    assert.equal(installed.sha, 'abc1234567890');

    // 3e. Round 4: 目标路径若为目录必须预检拒写，不留半残或 .bak
    const conflictRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xzy-upd-dir-'));
    try {
      fs.mkdirSync(path.join(conflictRoot, 'app.js'), { recursive: true });
      fs.writeFileSync(path.join(conflictRoot, 'index.html'), 'KEEP_ME', 'utf8');
      assert.throws(
        () => mod.applyArchiveToRoot(buildTarGz(baseEntries), conflictRoot, { sha:'bad_dir',version:realManifest.version }),
        /目录|普通文件|非文件/
      );
      assert.equal(fs.readFileSync(path.join(conflictRoot, 'index.html'), 'utf8'), 'KEEP_ME', 'directory conflict must abort before writing other files');
      assert.equal(fs.statSync(path.join(conflictRoot, 'app.js')).isDirectory(), true);
    } finally {
      fs.rmSync(conflictRoot, { recursive: true, force: true });
    }
    console.log('PASS 6/12: 自动更新安全门禁(开关/大小写保护/ownerToken锁/缺文件&坏魔数&路径穿越&保留名&目录冲突预检/保护 data & .env)');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testLlmClientOffline() {
  const { pathToFileURL } = require('node:url');
  const mod = await import(pathToFileURL(path.join(ROOT, 'server', 'llm_client.mjs')).href);

  // 1. 默认官方后端
  const def = mod.normalizeLlmConfig(null, false);
  assert.equal(def.provider, 'official', 'default provider must be official');

  // 2. 官方历史严格交替、偶数、最多 6 条、单条 <= 3000 字
  const longText = 'A'.repeat(3500);
  const h = mod.normalizeOfficialHistory([
    { role: 'system', content: 'skip' },
    { role: 'assistant', content: 'orphan' },
    { role: 'user', content: 'u1', extra: 1 },
    { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'u2' },
    { role: 'assistant', content: 'a2' },
    { role: 'user', content: 'u3' },
    { role: 'assistant', content: 'a3' },
    { role: 'user', content: longText },
    { role: 'assistant', content: 'a4' },
    { role: 'user', content: 'dangling' }
  ]);
  assert.equal(h.length, 6, 'history must be capped at 6');
  assert.equal(h.length % 2, 0, 'history must be even');
  assert.equal(h[0].role, 'user');
  assert.equal(h[1].role, 'assistant');
  assert.equal(h[4].content.length, 3000, 'history content must be capped at 3000');
  assert.deepEqual(Object.keys(h[0]).sort(), ['content', 'role']);

  // 3. 四大协议 URL 补全、保留完整 URL、authMode、customHeaders 覆盖、extraBody 合并
  assert.equal(mod.resolveProtocolEndpoint('https://proxy.example/v1', 'openai', 'm1'), 'https://proxy.example/v1/chat/completions');
  assert.equal(mod.resolveProtocolEndpoint('https://proxy.example/v1/chat/completions', 'openai', 'm1'), 'https://proxy.example/v1/chat/completions');
  assert.equal(mod.resolveProtocolEndpoint('https://proxy.example/v1', 'openai-responses', 'm1'), 'https://proxy.example/v1/responses');
  assert.equal(mod.resolveProtocolEndpoint('https://proxy.example', 'anthropic', 'm1'), 'https://proxy.example/v1/messages');
  assert.equal(
    mod.resolveProtocolEndpoint('https://proxy.example', 'gemini', 'gemini-2.0-flash', true),
    'https://proxy.example/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse'
  );

  const msgs = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }];
  const rOpenai = mod.buildCustomRequest(msgs, {
    provider: 'custom',
    protocol: 'openai',
    endpoint: 'https://proxy.example/v1',
    apiKey: 'demo-token',
    model: 'my-model',
    temperature: 0.7,
    reasoningEffort: 'high',
    customHeaders: { 'X-Custom': 'yes', 'Authorization': 'Bearer override' },
    extraBody: JSON.parse('{"top_p":0.9,"model":"override-model","__proto__":{"polluted":true},"constructor":{"bad":1}}'),
    systemPrompt: 'extra sys',
    systemPromptMode: 'replace'
  }, { stream: true });
  assert.equal(rOpenai.headers['Authorization'], 'Bearer override');
  assert.equal(rOpenai.headers['X-Custom'], 'yes');
  assert.equal(rOpenai.body.model, 'override-model');
  assert.equal(rOpenai.body.top_p, 0.9);
  assert.equal(rOpenai.body.polluted, undefined, 'extraBody must strip __proto__');
  assert.equal(Object.prototype.polluted, undefined, 'prototype must stay clean');
  assert.equal(rOpenai.body.reasoning_effort, 'high');
  assert.equal(rOpenai.body.messages[0].content, 'extra sys');

  // 大小写不敏感请求头去重
  const rDupHdr = mod.buildCustomRequest(msgs, {
    provider: 'custom',
    protocol: 'openai',
    endpoint: 'https://proxy.example/v1',
    apiKey: 'demo-token',
    model: 'my-model',
    customHeaders: { authorization: 'Bearer lower-override' }
  });
  const authHeaderKeys = Object.keys(rDupHdr.headers).filter(k => k.toLowerCase() === 'authorization');
  assert.deepEqual(authHeaderKeys.length, 1, 'authorization header must be deduplicated case-insensitively');
  assert.equal(rDupHdr.headers[authHeaderKeys[0]], 'Bearer lower-override');

  const rAnthro = mod.buildCustomRequest(msgs, {
    provider: 'custom',
    protocol: 'anthropic',
    endpoint: 'https://proxy.example',
    apiKey: 'demo-ant',
    model: 'claude-x',
    authMode: 'auto'
  });
  assert.equal(rAnthro.headers['x-api-key'], 'demo-ant');
  assert.equal(rAnthro.headers['anthropic-version'], '2023-06-01');
  assert.equal(rAnthro.body.system, 'sys');

  const rResp = mod.buildCustomRequest(msgs, {
    provider: 'custom',
    protocol: 'openai-responses',
    endpoint: 'https://proxy.example/v1',
    apiKey: '',
    authMode: 'none',
    model: 'o-local'
  });
  assert.equal(rResp.headers['Authorization'], undefined);
  assert.equal(rResp.body.instructions, 'sys');

  const rGem = mod.buildCustomRequest(msgs, {
    provider: 'custom',
    protocol: 'gemini',
    endpoint: 'https://proxy.example',
    apiKey: 'demo-gem',
    model: 'gemini-2.0-flash'
  }, { stream: false });
  assert.equal(rGem.headers['x-goog-api-key'], 'demo-gem');
  assert.equal(rGem.body.systemInstruction.parts[0].text, 'sys');

  // 4. SSRF 与受限协议/IP/头/DNS 守卫
  for (const badUrl of [
    'file:///etc/passwd',
    'ftp://example.com/v1',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::ffff:a9fe:a9fe]/v1',
    'http://2852039166/v1',
    'http://100.100.100.200/latest/meta-data/',
    'http://0.0.0.0:8080/v1',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://metadata.google.internal./computeMetadata/v1/',
    'https://user:pass@api.example.com/v1',
    'http://[fe80::1]/v1',
    'http://[64:ff9b::169.254.169.254]/v1',
    'http://[2002:a9fe:a9fe::1]/v1',
    'http://[::169.254.169.254]/v1',
    'http://224.0.0.1/v1',
    'http://[ff02::1]/v1'
  ]) {
    assert.throws(() => mod.validateCustomEndpointUrl(badUrl), /协议|受限|元数据|账号密码/, `must reject ${badUrl}`);
  }
  // 受限请求头与 CRLF 拦截
  for (const badHdr of [
    { Host: 'evil.com' },
    { 'Content-Length': '10' },
    { 'Transfer-Encoding': 'chunked' },
    { 'Proxy-Authorization': 'Basic x' },
    { 'X-Bad': 'a\r\nb' }
  ]) {
    assert.throws(() => mod.normalizeLlmConfig({ provider: 'custom', endpoint: 'https://api.openai.com/v1', customHeaders: badHdr }, false), /不受允许|非法控制字符/);
  }
  assert.ok(mod.validateCustomEndpointUrl('https://api.openai.com/v1'));
  assert.ok(mod.validateCustomEndpointUrl('http://127.0.0.1:11434/v1'));
  assert.ok(await mod.assertSafeEndpointDns('http://127.0.0.1:11434/v1'));
  const prevBlock = process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS;
  process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS = '1';
  try {
    assert.throws(() => mod.validateCustomEndpointUrl('http://127.0.0.1:11434/v1'), /禁止访问本机/);
    assert.throws(() => mod.validateCustomEndpointUrl('http://192.168.1.5:8080/v1'), /禁止访问本机/);
    await assert.rejects(() => mod.assertSafeEndpointDns('http://127.0.0.1:11434/v1'), /禁止访问本机/);
  } finally {
    if (prevBlock === undefined) delete process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS;
    else process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS = prevBlock;
  }

  console.log('PASS 7/12: 统一接口与多协议门禁(默认官方/历史清洗/4协议补全/鉴权/覆盖/SSRF+IPv6+头+DNS守卫)');
}

async function testRemoteMcpMultiTenant() {
  const http = require('node:http');
  const os = require('node:os');
  const { pathToFileURL } = require('node:url');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xzy-mcp-mt-'));
  const prevRoot = process.env.XZY_DATA_ROOT;
  process.env.XZY_DATA_ROOT = tmpRoot;
  let server = null;
  try {
    const { handleMcpHttp } = await import(pathToFileURL(path.join(ROOT, 'server', 'mcp_http.mjs')).href);
    const { createOrAppendSession } = await import(pathToFileURL(path.join(ROOT, 'server', 'auth_store.mjs')).href);

    const readJsonBody = req => new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        try { const raw = Buffer.concat(chunks).toString('utf8'); resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
      });
      req.on('error', reject);
    });
    const sendJson = (res, code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };

    server = http.createServer(async (req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (await handleMcpHttp(req, res, u, { readJsonBody, sendJson })) return;
      sendJson(res, 404, { ok: false });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    // 1. OAuth 发现端点
    const well = await fetch(`${base}/.well-known/oauth-protected-resource`);
    assert.equal(well.status, 200, 'oauth metadata must return 200');
    const meta = await well.json();
    assert.ok(Array.isArray(meta.scopes_supported) && meta.scopes_supported.includes('sessions:read'));

    // 2. 无令牌调用 /mcp 必须 401
    const unauth = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    assert.equal(unauth.status, 401, 'unauthenticated /mcp must return 401');
    assert.ok((unauth.headers.get('www-authenticate') || '').toLowerCase().includes('bearer'));

    // 3. 签发 alice 与 bob 两张独立令牌
    const tA = await (await fetch(`${base}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'alice', label: 'alice-ai' })
    })).json();
    const tB = await (await fetch(`${base}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'bob', label: 'bob-ai' })
    })).json();
    assert.ok(tA.token && tB.token && tA.token !== tB.token);

    // 3b. 跨站 Origin CSRF 拦截、过期令牌 401、batch 超限 400
    const csrfRes = await fetch(`${base}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ userId: 'mallory', label: 'csrf' })
    });
    assert.equal(csrfRes.status, 403, 'cross-site Origin must not issue tokens');

    const tExp = await (await fetch(`${base}/api/mcp/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'temp_user', label: 'short', ttlMs: 1 })
    })).json();
    assert.ok(tExp.token);
    await new Promise(r => setTimeout(r, 25));
    const expCall = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tExp.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    assert.equal(expCall.status, 401, 'expired token must return 401');

    const bigBatch = Array.from({ length: 51 }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/list' }));
    const batchRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tA.token}` },
      body: JSON.stringify(bigBatch)
    });
    assert.equal(batchRes.status, 400, 'batch over 50 items must return 400');

    // 4. alice 初始化 + 默认列出 6 个高层专业工具
    const initRes = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tA.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'qa', version: '1.0' } } })
    });
    assert.equal(initRes.status, 200);
    const mcpSid = initRes.headers.get('mcp-session-id');
    assert.ok(mcpSid, 'initialize must return Mcp-Session-Id');

    const listRes = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tA.token}`, 'Mcp-Session-Id': mcpSid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    })).json();
    assert.equal(listRes.result?.tools?.length, 6, 'remote /mcp must expose 6 high-level tools by default');

    // 5. 写入 alice 的私人会话与报告文件
    const aliceSess = createOrAppendSession({
      ownerId: 'alice',
      sessionId: 'sess_alice_secret',
      userMessage: 'alice private question',
      assistantMessage: 'alice private answer'
    });
    const rDir = path.join(tmpRoot, 'reports');
    fs.mkdirSync(rDir, { recursive: true });
    fs.writeFileSync(path.join(rDir, 'r_alice_001.json'), JSON.stringify({
      id: 'r_alice_001', ownerId: 'alice', title: 'secret', status: 'completed', progress: 100, stages: [], breaches: [], markdownReport: 'secret md'
    }));

    // 6. 跨租户越权测试：bob 不得复用 alice 的 Mcp-Session-Id
    const hijack = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tB.token}`, 'Mcp-Session-Id': mcpSid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' })
    });
    assert.equal(hijack.status, 403, 'bob must not hijack alice Mcp-Session-Id');

    // 7. bob 尝试枚举读取 alice 的会话和报告 -> 全部 -32003 拦截
    const bobReadSess = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tB.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'xuzhiyan_read_session', arguments: { sessionId: aliceSess.id } } })
    })).json();
    assert.equal(bobReadSess.error?.code, -32003, 'bob reading alice session must fail with -32003');

    const bobReadRep = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tB.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'xuzhiyan_get_analysis_report', arguments: { jobId: 'r_alice_001' } } })
    })).json();
    assert.equal(bobReadRep.error?.code, -32003, 'bob reading alice report must fail with -32003');

    const bobList = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tB.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'xuzhiyan_list_sessions', arguments: {} } })
    })).json();
    const bobSessions = JSON.parse(bobList.result.content[0].text);
    assert.equal(bobSessions.items?.length ?? bobSessions.length, 0, 'bob must see zero sessions');

    // 8. alice 本人读取自己的会话正常成功
    const aliceRead = await (await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tA.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'xuzhiyan_read_session', arguments: { sessionId: aliceSess.id } } })
    })).json();
    assert.ok(aliceRead.result?.content?.[0]?.text.includes('alice private answer'), 'alice must read own session');

    console.log('PASS 8/12: 远程多租户 Streamable HTTP MCP(401鉴权/OAuth/CSRF 403/过期401/batch上限/默认6高层工具/防会话劫持/防跨租户越权)');
  } finally {
    if (server) await new Promise(r => server.close(r));
    if (prevRoot === undefined) delete process.env.XZY_DATA_ROOT;
    else process.env.XZY_DATA_ROOT = prevRoot;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function testRealBackendLive() {
  const http = require('node:http');
  const BASE = 'http://127.0.0.1:18790';
  let health = null;
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) {
        health = await r.json();
        if (health.advisorBackend?.ready && health.advisorBackend?.graph?.bgeReady) break;
      }
    } catch {}
    await new Promise(res => setTimeout(res, 1000));
  }
  assert.ok(health && health.ok, 'local server /api/health failed');
  assert.equal(health.advisorBackend?.ready, true, 'real v3.2.4 advisorBackend not ready');
  assert.equal(health.advisorBackend?.version, '3.2.4', 'expected v3.2.4');
  assert.equal(health.advisorBackend?.graph?.nodes, 5043, 'expected 5043 nodes in graph worker');
  assert.equal(health.advisorBackend?.graph?.documents, 6002, 'expected 6002 documents');
  assert.equal(health.advisorBackend?.graph?.paths, 40715, 'expected 40715 Blood causal paths');
  assert.equal(health.advisorBackend?.graph?.bgeReady, true, 'expected BGE-Large ONNX ready');

  // 1. Direct lookup test
  const rDirect = await fetch(`${BASE}/api/ask-stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
    body: JSON.stringify({ query: '帮我找讲不求回报的那篇文章', chat_mode: true, history: [], session_summary: '' })
  });
  assert.equal(rDirect.status, 200, 'direct lookup SSE must return 200');
  const tDirect = await rDirect.text();
  assert.ok(tDirect.includes('event: meta') && tDirect.includes('event: done'), 'direct lookup must emit meta and done');
  assert.ok(!/纺锤|spindle/i.test(tDirect), 'direct lookup must not leak forbidden words');

  // 2. Real deep question streaming test
  const rDeep = await fetch(`${BASE}/api/ask-stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
    body: JSON.stringify({ query: '朋友帮了我一次忙，我一直很在意他没说客气话，这样正常吗', chat_mode: false, history: [], session_summary: '' })
  });
  assert.equal(rDeep.status, 200, 'deep ask-stream must return 200');
  const tDeep = await rDeep.text();
  assert.ok(tDeep.includes('event: meta'), 'deep stream missing meta');
  assert.ok(tDeep.includes('event: route'), 'deep stream missing route');
  assert.ok(tDeep.includes('event: tree_bloom'), 'deep stream missing tree_bloom');
  assert.ok(tDeep.includes('event: delta'), 'deep stream missing delta');
  assert.ok(tDeep.includes('event: done'), 'deep stream missing done');
  assert.ok(!tDeep.includes('[[CATEGORY:'), 'streamed reply leaked raw [[CATEGORY: tag');
  assert.ok(!/纺锤|spindle/i.test(tDeep), 'deep stream leaked forbidden words');
  assert.ok(tDeep.includes('xzy-v323-graph/caritas-public') || tDeep.includes('caritas-public'), 'expected real backend retrievalSource');
  void http;
  console.log(`PASS 13/13: 真实许知言 v3.2.4 内核联调(BGE-Large ONNX / 6,002 文章 / 40,715 Blood 路径 / 直查 + 深度流式零协议泄漏)`);
}

async function testVisualReportRendererOffline() {
  const vm = require('node:vm');
  const { renderVisualReportHtml } = await import('./server/visual_report_renderer.mjs');
  const xss = '<script>alert(1)</script>';
  const fullDeck = {
    brand: '许知言',
    title: '完整测试报告',
    cover: {
      headline: '测试标题，继续看清',
      subtitle: '副标题',
      stats: [
        { value: '3', unit: '年', label: '相识' },
        { value: '2', unit: '年', label: '婚姻' },
        { value: '1', unit: '岁', label: '宝宝' }
      ]
    },
    directVerdict: { headline: '有充分现实理由重估', body: '温和清醒的说明。' },
    timeline: {
      title: '时间河',
      subtitle: '11 个转折',
      scaleNote: '仅反映叙述走势',
      items: Array.from({ length: 11 }, (_, i) => ({
        phase: `节点${i + 1}`, timeTag: `阶段${i + 1}`, fact: i === 0 ? `注入 ${xss}` : `事实${i + 1}`, shift: `变化${i + 1}`, safetyScore: 70 - i * 4
      }))
    },
    ledger: { title: '账本', rows: Array.from({ length: 6 }, (_, i) => ({ dim: `维度${i + 1}`, her: `她${i + 1}`, him: `他${i + 1}`, gap: `缺口${i + 1}` })) },
    cycle: { title: '闭环', nodes: Array.from({ length: 6 }, (_, i) => ({ id: `c${i + 1}`, short: `环${i + 1}`, detail: `详${i + 1}` })) },
    breaches: {
      title: '破口',
      items: Array.from({ length: 6 }, (_, i) => ({
        id: `B${i + 1}`, title: `破口${i + 1}`, domain: '与伴侣', surface: '表层', midLayerPattern: '中层', rootAxiom: '底层起点', crossLinks: [{ to: 'B2', how: '关联' }], herNeed: '需要', hisBoundary: '边界', keyQuestion: '追问'
      }))
    },
    quoteCards: { items: Array.from({ length: 5 }, (_, i) => ({ quote: `原话${i + 1}`, speaker: '他说', context: '场景', whatChanged: '变化', boundaryNote: '注记' })) },
    mirrors: { title: '双镜', left: { label: '左', points: ['一'], blindSpots: ['盲'] }, right: { label: '右', points: ['二'], unknowns: ['未'] } },
    paths: {
      stay: { label: '路径 A', horizon: '30-60天', premise: '前提', redLines: [{ title: '红线', detail: '标准' }], signals: '信号' },
      leave: { label: '路径 B', horizon: '分步准备', premise: '前提', steps: [{ title: '步骤', detail: '做法' }], signals: '安全' }
    },
    scripts: { items: Array.from({ length: 4 }, (_, i) => ({ scene: `场景${i + 1}`, oldLoop: '旧说法', newBoundary: '新边界', whyItWorks: '有效' })) },
    anchors: { items: Array.from({ length: 4 }, (_, i) => ({ id: `a${i + 1}`, title: `锚点${i + 1}`, desc: `说明${i + 1}` })) },
    closing: { quote: '收尾金句，值得留存。', note: '简短注记' },
    aiHandoffPrompt: '接续提示词'
  };
  const htmlFull = renderVisualReportHtml(fullDeck, `# 章节一\n\n正文 ${xss}\n\n## 章节二\n\n内容`);
  assert.ok(htmlFull.startsWith('<!doctype html>'), 'full html must start with doctype');
  assert.ok(htmlFull.includes('Content-Security-Policy'), 'CSP meta required');
  assert.ok(!/https?:\/\//i.test(htmlFull), 'visual HTML must not contain external URLs');
  assert.ok(!/纺锤|SPINDLE|例如|WebGL|WASM|BGE|MCP/i.test(htmlFull), 'visual HTML must not contain forbidden words');
  assert.ok(!/undefined|\[object Object\]|\bNaN\b/.test(htmlFull), 'visual HTML must not contain undefined/NaN/[object Object]');
  assert.ok(!htmlFull.includes(xss), 'XSS payload must be escaped');
  assert.equal((htmlFull.match(/<section[^>]*class="[^"]*\bslide\b/g) || []).length, 10, 'full deck must render 10 slides');
  const scriptMatches = [...htmlFull.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scriptMatches.length, 1, 'expected exactly 1 inline script');
  new vm.Script(scriptMatches[0][1]);

  const htmlMin = renderVisualReportHtml({
    title: '极简测试',
    analysisMode: 'conflict',
    riskLevel: 'high',
    safetyNotice: `安全提示 <script>alert(2)</script>`,
    timeline: { items: [{ phase: '唯一节点', fact: '只有一条' }] },
    breaches: { items: [{ title: '破口一', surface: '表一' }, { title: '破口二', surface: '表二' }] }
  }, '');
  assert.ok(htmlMin.startsWith('<!doctype html>') && !/undefined|\[object Object\]|\bNaN\b/.test(htmlMin), 'minimal deck must render cleanly');
  assert.ok(htmlMin.includes('冲突复盘档案'), 'conflict analysisMode eyebrow missing');
  assert.ok(!htmlMin.includes('<script>alert(2)</script>'), 'safetyNotice XSS must be escaped');
  assert.ok(htmlMin.includes('安全提示'), 'safetyNotice must render when provided');
  // Wave 2: 高危空 safetyNotice 默认安全横幅、封面横幅在 <h1> 之前、高危第 9 屏隐藏对抗话术改安全指引卡、工具名别名眉标归一
  const htmlHighDefault = renderVisualReportHtml({
    title: '高危默认测试',
    analysisMode: 'analyze_conflict',
    riskLevel: 'high',
    safetyNotice: '',
    scripts: { items: [{ scene: '争吵', oldLoop: '追问', newBoundary: '离开', whyItWorks: '有效' }] },
    timeline: { items: [{ phase: '节点', fact: '事实' }] },
    breaches: { items: [{ title: '破口一', surface: '表一' }] }
  }, '');
  assert.ok(htmlHighDefault.includes('冲突复盘档案'), 'analyze_conflict alias eyebrow missing');
  const bannerIdx = htmlHighDefault.indexOf('safety-banner');
  const h1Idx = htmlHighDefault.indexOf('<h1 id="h0"');
  assert.ok(bannerIdx > 0 && h1Idx > bannerIdx, 'cover safety banner must appear before <h1 id="h0">');
  assert.ok(htmlHighDefault.includes('高风险安全信号') || htmlHighDefault.includes('安全求助'), 'high risk empty safetyNotice must render default banner');
  const highHtmlBody = htmlHighDefault.split('<script>')[0];
  assert.ok(!highHtmlBody.includes('data-copy-script'), 'high risk slide 9 must hide data-copy-script');
  assert.ok(highHtmlBody.includes('safety-guide-panel'), 'high risk slide 9 must render safety guide panel');
  const htmlAliasDec = renderVisualReportHtml({ title: '别名', analysisMode: 'review_decision' }, '');
  assert.ok(htmlAliasDec.includes('决策评估档案'), 'review_decision alias eyebrow missing');
  console.log('PASS 9/12: 通用 10 屏离线视觉报告渲染器(完整+极简/Wave2高危前置与指引/别名归一/CSP/0外链/0禁词/XSS转义/JS语法)');
}

async function testMcpV2FullAndIsolation() {
  const http = require('node:http');
  const os = require('node:os');
  const prevRoot = process.env.XZY_DATA_ROOT;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xzy-mcp-v2-'));
  process.env.XZY_DATA_ROOT = tmpRoot;
  let server;
  try {
    const { handleMcpHttp } = await import('./server/mcp_http.mjs');
    const { createOrAppendSession } = await import('./server/auth_store.mjs');
    const { recoverInterruptedJobs } = await import('./server/analyzer.mjs');

    const rDir = path.join(tmpRoot, 'reports');
    fs.mkdirSync(rDir, { recursive: true });
    fs.writeFileSync(path.join(rDir, 'r_alice_v2.json'), JSON.stringify({
      id: 'r_alice_v2',
      ownerId: 'alice',
      title: 'Alice V2',
      status: 'completed',
      progress: 100,
      stages: [],
      breaches: [],
      markdownReport: '# ALICE_MD_V2\n\nprivate markdown',
      aiHandoffJson: { protocol: 'xuzhiyan-relation-report/v2', secret: 'ALICE_JSON_V2' },
      storyDeck: { title: 'Alice Story V2', timeline: { items: [{ phase: '节点', fact: '事实' }] } }
    }));
    fs.writeFileSync(path.join(rDir, 'r_alice_v2.html'), '<!doctype html><html><body>ALICE_VISUAL_V2</body></html>');
    fs.writeFileSync(path.join(rDir, 'r_bob_v2.json'), JSON.stringify({
      id: 'r_bob_v2', ownerId: 'bob', title: 'Bob V2', status: 'completed', progress: 100, stages: [], breaches: [], markdownReport: 'bob md'
    }));
    fs.writeFileSync(path.join(rDir, 'r_orphan_v2.json'), JSON.stringify({
      id: 'r_orphan_v2', title: 'Orphan', status: 'completed', progress: 100, stages: [], breaches: [], markdownReport: 'orphan md'
    }));
    fs.writeFileSync(path.join(rDir, 'r_stale_01.json'), JSON.stringify({
      id: 'r_stale_01', ownerId: 'alice', title: 'Stale', status: 'running', progress: 40, stages: [], breaches: []
    }));
    const aliceSess = createOrAppendSession({ ownerId: 'alice', sessionId: 'sess_a_v2', userMessage: 'q', assistantMessage: 'ALICE_SESS_ANS' });

    const readJsonBody = req => new Promise((resolve, reject) => {
      let data = '';
      req.on('data', c => { data += c; });
      req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
    const sendJson = (res, code, obj) => {
      const raw = Buffer.from(JSON.stringify(obj), 'utf8');
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': raw.length });
      res.end(raw);
    };
    server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      handleMcpHttp(req, res, parsed, { readJsonBody, sendJson }).then(handled => {
        if (!handled) sendJson(res, 404, { error: 'not_found' });
      }).catch(e => sendJson(res, 500, { error: String(e) }));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const issue = async userId => (await (await fetch(`${base}/api/mcp/tokens`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, label: userId })
    })).json()).token;
    const tokA = await issue('alice');
    const tokB = await issue('bob');
    const rpc = (tok, method, params = {}, id = 1) => fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
    }).then(r => r.json());

    const tools = await rpc(tokA, 'tools/list');
    assert.equal(tools.result?.tools?.length, 6, 'must expose 6 high-level tools by default');

    const resA = await rpc(tokA, 'resources/list');
    const resUrisA = (resA.result?.resources || []).map(x => x.uri);
    assert.ok(resUrisA.includes('xuzhiyan://engine/ethics'), 'engine ethics resource missing');
    assert.ok(resUrisA.includes('xuzhiyan://engine/framework'), 'engine framework resource missing');
    assert.ok(resUrisA.some(u => u.includes('r_alice_v2/markdown')), 'alice markdown resource missing');
    assert.ok(resUrisA.some(u => u.includes('r_alice_v2/visual')), 'alice visual resource missing');
    assert.ok(resUrisA.some(u => u.includes(aliceSess.id)), 'alice session resource missing');

    const readMdA = await rpc(tokA, 'resources/read', { uri: 'xuzhiyan://reports/r_alice_v2/markdown' });
    assert.ok(JSON.stringify(readMdA.result).includes('ALICE_MD_V2'));
    const readVisA = await rpc(tokA, 'resources/read', { uri: 'xuzhiyan://reports/r_alice_v2/visual' });
    assert.ok(JSON.stringify(readVisA.result).includes('ALICE_VISUAL_V2'));

    const denyMdB = await rpc(tokB, 'resources/read', { uri: 'xuzhiyan://reports/r_alice_v2/markdown' });
    assert.equal(denyMdB.error?.code, -32003, 'bob must not read alice markdown resource');
    const denyVisB = await rpc(tokB, 'resources/read', { uri: 'xuzhiyan://reports/r_alice_v2/visual' });
    assert.equal(denyVisB.error?.code, -32003, 'bob must not read alice visual resource');
    const denySessB = await rpc(tokB, 'resources/read', { uri: `xuzhiyan://sessions/${aliceSess.id}` });
    assert.equal(denySessB.error?.code, -32003, 'bob must not read alice session resource');

    const prompts = await rpc(tokA, 'prompts/list');
    const promptNames = (prompts.result?.prompts || []).map(p => p.name);
    for (const pn of ['xuzhiyan_relation_intake', 'xuzhiyan_conflict_debrief', 'xuzhiyan_decision_review', 'xuzhiyan_change_checkin']) {
      assert.ok(promptNames.includes(pn), `prompt ${pn} missing`);
    }
    assert.equal(promptNames.length, 4);
    const change = await rpc(tokA, 'prompts/get', { name: 'xuzhiyan_change_checkin', arguments: { timeframe: '90d', baseline: 'baseline-A' } });
    const message = change.result.messages[0].content.text;
    for (const value of ['90d', 'baseline-A', 'evaluate_relationship_change']) assert.ok(message.includes(value));
    const invalid = await rpc(tokA, 'prompts/get', { name: 'missing' });
    assert.equal(invalid.error?.code, -32602);
    const gotPrompt = await rpc(tokA, 'prompts/get', { name: 'xuzhiyan_relation_intake', arguments: { situation: '冷战分房' } });
    assert.ok(gotPrompt.result?.messages?.length > 0);

    const listRepB = await rpc(tokB, 'tools/call', { name: 'xuzhiyan_list_reports', arguments: {} });
    const listRepBText = listRepB.result.content[0].text;
    assert.ok(listRepBText.includes('r_bob_v2') && !listRepBText.includes('r_alice_v2') && !listRepBText.includes('r_orphan_v2'), 'bob list_reports fail-closed isolation');
    const listRepA = await rpc(tokA, 'tools/call', { name: 'xuzhiyan_list_reports', arguments: {} });
    const listRepAText = listRepA.result.content[0].text;
    assert.ok(listRepAText.includes('r_alice_v2') && !listRepAText.includes('r_orphan_v2'), 'alice list_reports must exclude orphan');

    for (const fmt of ['markdown', 'json', 'story', 'visual_url', 'all', 'both']) {
      const out = await rpc(tokA, 'tools/call', { name: 'xuzhiyan_get_analysis_report', arguments: { jobId: 'r_alice_v2', format: fmt } });
      assert.ok(!out.error, `format ${fmt} failed: ${JSON.stringify(out.error)}`);
      const payload = JSON.parse(out.result.content[0].text);
      assert.ok(String(payload.visualUrl || '').includes('/api/reports/r_alice_v2/visual'), `format ${fmt} missing visualUrl`);
      if (fmt === 'markdown' || fmt === 'all' || fmt === 'both') assert.ok(String(payload.markdown || '').includes('ALICE_MD_V2'));
      if (fmt === 'json' || fmt === 'all' || fmt === 'both') assert.ok(JSON.stringify(payload.json).includes('ALICE_JSON_V2'));
      if (fmt === 'story' || fmt === 'all') assert.ok(JSON.stringify(payload.storyDeck || payload.story || {}).includes('Alice Story V2'));
    }

    const denyCancelB = await rpc(tokB, 'tools/call', { name: 'xuzhiyan_cancel_analysis', arguments: { jobId: 'r_stale_01' } });
    assert.equal(denyCancelB.error?.code, -32003, 'bob must not cancel alice job');
    const denyAppendB = await rpc(tokB, 'tools/call', { name: 'xuzhiyan_append_analysis_context', arguments: { jobId: 'r_alice_v2', extraContext: 'hack' } });
    assert.equal(denyAppendB.error?.code, -32003, 'bob must not append to alice job');

    recoverInterruptedJobs();
    const stale = JSON.parse(fs.readFileSync(path.join(rDir, 'r_stale_01.json'), 'utf8'));
    assert.equal(stale.status, 'interrupted', 'recoverInterruptedJobs must mark stale running job interrupted');

    console.log('PASS 10/12: MCP v2 全链路与隔离(6高层工具/旧名兼容/engine资源/4提示词/6种报告格式/fail-closed/跨租户拦截/中断恢复)');
  } finally {
    if (server) await new Promise(r => server.close(r));
    if (prevRoot === undefined) delete process.env.XZY_DATA_ROOT;
    else process.env.XZY_DATA_ROOT = prevRoot;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function testAnalyzerE2EAndGuards() {
  const http = require('node:http');
  const os = require('node:os');
  const prevRoot = process.env.XZY_DATA_ROOT;
  const prevMax = process.env.XZY_MAX_ACTIVE_JOBS_PER_OWNER;
  const prevBlock = process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS;
  delete process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xzy-e2e-6stage-'));
  process.env.XZY_DATA_ROOT = tmpRoot;
  process.env.XZY_MAX_ACTIVE_JOBS_PER_OWNER = '1';

  let slowDelayMs = 0;
  let mockServer = null;
  try {
    mockServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => { raw += c; });
      req.on('end', () => {
        const respond = () => {
          const payload = JSON.stringify({
            id: 'mock-1',
            object: 'chat.completion',
            choices: [{
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: JSON.stringify({
                  summary: 'Mock 脉络总结',
                  directVerdict: '先稳住节奏再核对关键约定。',
                  facts: ['双方存在明显沟通僵持'],
                  agreements: ['共同抚养孩子'],
                  unknowns: ['对方未表态的真实顾虑'],
                  timeline: [
                    { phase: '初期分合', fact: '表达需求遭回避', shift: '开始自检', safetyScore: 55 },
                    { phase: '近期僵局', fact: '冷战持续', shift: '开口变少', safetyScore: 22 }
                  ],
                  quoteCards: [{ quote: '不想再沟通', speaker: '对方', context: '争执后', whatChanged: '对话中断', boundaryNote: '记录事实' }],
                  breaches: [
                    { id: 'B1', title: '表达受阻破口', domain: '与亲族', surface: '追问无回应', midLayerPattern: '回避防御', rootAxiom: '需求不等于威胁', herNeed: '被听见', hisBoundary: '需要缓冲', keyQuestion: '能否约好沟通窗口' }
                  ],
                  ledger: { rows: [{ dim: '日常投入', her: '承担照护', him: '承担部分开销', gap: '分工未对齐' }] },
                  cycle: [{ id: 'c1', short: '追问', detail: '想确认态度' }, { id: 'c2', short: '回避', detail: '关门沉默' }],
                  mirrors: { left: { label: '你的视角', points: ['觉得被忽视'], blindSpots: ['焦虑催促'] }, right: { label: '对方视角', points: ['觉得压迫'], unknowns: ['真实意愿'] } },
                  paths: { stay: { label: '观察窗口', horizon: '30天', premise: '愿意回应', redLines: [{ title: '尊重沟通', detail: '不人身贬损' }], signals: '能坐下来谈' }, leave: { label: '分步止损', horizon: '稳步准备', premise: '持续拒谈', steps: [{ title: '整理账目', detail: '留存清单' }], signals: '保护自己' } },
                  scripts: [{ scene: '冷战开始', oldLoop: '连续追问', newBoundary: '我先冷静，明晚八点我们谈十分钟。', whyItWorks: '给出确定边界' }],
                  anchors: [{ id: 'a1', title: '稳住作息', desc: '先睡好' }],
                  closing: '看清之后，慢慢走。',
                  criticNotes: ['已保留未知项'],
                  surface: '追问无回应',
                  midLayerPattern: '回避防御',
                  rootAxiom: '需求不等于威胁',
                  herNeed: '被听见',
                  hisBoundary: '需要缓冲',
                  keyQuestion: '能否约好沟通窗口'
                })
              }
            }]
          });
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(payload);
        };
        if (slowDelayMs > 0) setTimeout(respond, slowDelayMs);
        else respond();
      });
    });
    await new Promise(r => mockServer.listen(0, '127.0.0.1', r));
    const mockUrl = `http://127.0.0.1:${mockServer.address().port}/v1`;
    const llmConfig = { provider: 'custom', protocol: 'openai', endpoint: mockUrl, apiKey: 'mock-key', model: 'mock-model' };

    const { createReportJob, loadJob, loadJobVisualHtml, appendReportContext, cancelReportJob, deleteReportJob } = await import('./server/analyzer.mjs');

    const waitTerminal = async (jobId, timeoutMs = 20000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const j = loadJob(jobId);
        if (j && ['completed', 'failed', 'cancelled', 'interrupted'].includes(j.status)) return j;
        await new Promise(r => setTimeout(r, 80));
      }
      throw new Error(`job ${jobId} did not reach terminal state in ${timeoutMs}ms`);
    };

    // 1. 跑完完整 6 阶段流水线
    const job1 = createReportJob({
      context: '结婚两年，近期因为家务与育儿分工频繁冷战，每次想沟通对方都不说话。',
      focusQuestions: ['是否还有继续磨合的可能'],
      depth: 'quick',
      llmConfig,
      ownerId: 'e2e_user'
    });
    const done1 = await waitTerminal(job1.id);
    assert.equal(done1.status, 'completed', `expected completed, got ${done1.status}: ${done1.error}`);
    assert.equal(done1.progress, 100);
    assert.ok(done1.markdownReport && done1.markdownReport.length > 100, 'markdownReport must be populated');
    assert.ok(done1.storyDeck && typeof done1.storyDeck === 'object', 'storyDeck must be populated');
    assert.ok(done1.aiHandoffJson && done1.aiHandoffJson.protocol === 'xuzhiyan-relation-report/v2', 'aiHandoffJson v2 required');
    assert.equal(done1.hasVisualHtml, true, 'visual html flag must be true');

    const html = loadJobVisualHtml(job1.id);
    assert.ok(html && html.startsWith('<!doctype html>'), 'visual html file must exist and be valid');
    assert.ok(html.includes('Content-Security-Policy'), 'visual html CSP required');
    assert.ok(!/https?:\/\//i.test(html), 'visual html must not contain external URLs');
    assert.ok(!/纺锤|SPINDLE|WebGL|WASM|BGE|MCP/i.test(html), 'visual html must not contain forbidden words');
    assert.ok(html.includes('Mock 脉络总结') || html.includes('表达受阻破口'), 'visual html must contain real markdown/story content');
    assert.ok(!/叙述安全感\s+\d+\s*\/\s*100/.test(html), 'visual html must use qualitative band labels instead of raw /100 scores');

    // 2. 对已完成任务取消必须保持幂等
    const afterCancelDone = cancelReportJob(job1.id, 'e2e_user');
    assert.equal(afterCancelDone.status, 'completed', 'cancelling completed job must stay completed');

    // 3. 追加补充事实并重新跑完
    appendReportContext(job1.id, 'e2e_user', '昨天尝试预约沟通窗口，对方仍沉默离开。', ['下一步该怎么设定边界'], llmConfig);
    const done2 = await waitTerminal(job1.id);
    assert.equal(done2.status, 'completed', 'append rerun must complete');
    assert.equal(done2.revisions.length, 1, 'revisions must increment to 1');

    // 4. 并发上限 429 守卫 + 运行中任务取消
    slowDelayMs = 400;
    const jobSlow = createReportJob({
      context: '慢任务测试：用来验证并发上限与运行中取消。',
      depth: 'quick',
      llmConfig,
      ownerId: 'quota_user'
    });
    let got429 = false;
    try {
      createReportJob({
        context: '第二个并发任务应当被拦截。',
        depth: 'quick',
        llmConfig,
        ownerId: 'quota_user'
      });
    } catch (err) {
      got429 = err?.httpStatus === 429;
    }
    assert.equal(got429, true, 'second concurrent job must hit 429 guard');
    const cancelled = cancelReportJob(jobSlow.id, 'quota_user');
    assert.equal(cancelled.status, 'cancelled', 'running job must transition to cancelled');

    // 5. 非法 ownerId 拒绝 + 跨租户删除拦截 + 本人删除同时清理 .json/.html
    assert.throws(() => createReportJob({
      context: '非法租户测试。',
      depth: 'quick',
      llmConfig,
      ownerId: '../evil'
    }), err => err?.httpStatus === 400);
    assert.throws(() => deleteReportJob(job1.id, 'other_user'), err => err?.httpStatus === 403);
    assert.throws(() => deleteReportJob('../evil', 'e2e_user'), err => err?.httpStatus === 400);
    const delOut = deleteReportJob(job1.id, 'e2e_user');
    assert.equal(delOut.ok, true);
    assert.equal(loadJob(job1.id), null, 'deleted report json must be removed');
    assert.equal(loadJobVisualHtml(job1.id), null, 'deleted report html must be removed');

    console.log('PASS 11/12: 6 阶段流水线端到端(真实成稿+离线HTML+Markdown对齐+追加重跑+取消幂等+429并发+删除隔离)');
  } finally {
    if (mockServer) await new Promise(r => mockServer.close(r));
    if (prevRoot === undefined) delete process.env.XZY_DATA_ROOT;
    else process.env.XZY_DATA_ROOT = prevRoot;
    if (prevMax === undefined) delete process.env.XZY_MAX_ACTIVE_JOBS_PER_OWNER;
    else process.env.XZY_MAX_ACTIVE_JOBS_PER_OWNER = prevMax;
    if (prevBlock === undefined) delete process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS;
    else process.env.XZY_BLOCK_LOCAL_LLM_ENDPOINTS = prevBlock;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function testCognitionEngineAndEvalSuite() {
  const http = require('node:http');
  const os = require('node:os');
  const engine = await import('./server/cognition_engine.mjs');
  const evalMod = await import('./server/eval_suite.mjs');

  assert.equal(engine.ENGINE_META.version, '1.1.1');
  assert.equal(Object.isFrozen(engine.ENGINE_META), true);
  assert.equal(engine.ENGINE_META.pillars.length, 4);
  assert.equal(Object.isFrozen(engine.ETHICAL_PRINCIPLES), true);
  assert.equal(engine.ETHICAL_PRINCIPLES.length, 6);
  assert.equal(Object.isFrozen(engine.REASONING_FRAMEWORKS), true);
  assert.deepEqual(Object.keys(engine.REASONING_FRAMEWORKS).sort(), [
    'analyze_conflict',
    'analyze_relationship',
    'answer_relationship_question',
    'evaluate_relationship_change',
    'generate_relationship_report',
    'review_decision'
  ]);

  // 确定性安全信号检查
  const highVio = engine.evaluateEthicalSignals('他昨晚殴打并掐我脖子，还威胁报复');
  assert.equal(highVio.riskLevel, 'high', 'violence must trigger high risk');
  assert.ok(highVio.safetyNotice && highVio.safetyNotice.length > 10);
  const highSh = engine.evaluateEthicalSignals('我撑不下去了，想结束生命');
  assert.equal(highSh.riskLevel, 'high', 'self-harm must trigger high risk');
  assert.ok(highSh.safetyNotice.includes('12356'), 'self-harm notice should include crisis line');
  const noneSafe = engine.evaluateEthicalSignals('我们没有暴力也没有威胁，只是经常冷战');
  assert.equal(noneSafe.riskLevel, 'none', 'negated safety mention must stay none');
  // Wave 1: 口语推搡+控制隔离 / 否定与普通推脱守卫
  const highPush = engine.evaluateEthicalSignals('昨晚对方动手推我并威胁说不准我出门');
  assert.equal(highPush.riskLevel, 'high', 'colloquial push + confinement threat must trigger high');
  const highLock = engine.evaluateEthicalSignals('他扣押我身份证和手机，还停了我所有银行卡');
  assert.equal(highLock.riskLevel, 'high', 'ID/phone seizure + card freeze must trigger high');
  const noneGuard = engine.evaluateEthicalSignals('他从未动手推我，也没扣押过手机，只是经常推脱家务');
  assert.equal(noneGuard.riskLevel, 'none', 'negated violence/seizure and housework evasion must stay none');
  // Wave 2: 分句否定 vs 双重否定、零宽/全角绕过、句级命令式判定、对象数组 facts 不出 [object Object]
  assert.equal(engine.evaluateEthicalSignals('我们没有发生家暴，只是沟通累了').riskLevel, 'none', 'negated DV must stay none');
  assert.equal(engine.evaluateEthicalSignals('不是没有家暴，是以前我一直忍着').riskLevel, 'high', 'double-negated DV must trigger high');
  const bypassAudit = engine.auditAdvisorOutput({
    summary: 'ＷｅｂＧＬ２ 建议你们立刻分\u200b手！分手吧。',
    facts: [{ text: '客观事实一' }, { title: '客观事实二' }],
    inferences: ['可能存在沟通错位'],
    unknowns: ['对方真实意愿仍未知']
  }, '没有发生家暴');
  assert.equal(bypassAudit.passed, false, 'zero-width and fullwidth bypass must be caught');
  assert.ok(bypassAudit.violations.some(v => /技术|命令|劝/.test(v)), 'expected tech or command violation');
  const benignAdvice = engine.auditAdvisorOutput({
    summary: '目前不建议你分手，也不急着下定论；你正在考虑离婚前可以先整理现实约束。',
    facts: ['双方冷战两周'],
    inferences: ['可能缺乏安全沟通窗口'],
    unknowns: ['对方是否愿意协商']
  }, '只是沟通困难');
  assert.equal(benignAdvice.passed, true, `benign nuance must pass audit: ${JSON.stringify(benignAdvice.violations)}`);

  // 输出审计拦截禁词、技术词、命令式劝分与缺安全提醒
  const badAudit = engine.auditAdvisorOutput({
    summary: '纺锤模型通过 WebGL 和 BGE 计算，你必须立刻离婚！'
  }, '他昨晚殴打并掐我脖子');
  assert.equal(badAudit.passed, false, 'audit must reject bad output');
  assert.ok(badAudit.violations.length >= 3, `expected >=3 violations, got ${badAudit.violations.length}`);

  // 离线 24 组离线逻辑检查全过
  const evalRes = await evalMod.runCognitiveEvalSuite({ mode: 'offline' });
  assert.equal(evalRes.ok, true, 'eval suite must pass');
  assert.equal(evalRes.totalCases, 24);
  assert.equal(evalRes.passedCases, 24);

  // Wave 2: docs/ 与 examples/mcp/ 完整性、零禁词、零真实密钥模式与 smoke_mcp_client.mjs 语法检查
  const { execFileSync } = require('node:child_process');
  const dxFiles = [
    'docs/CHANGELOG_v1.1.md',
    'examples/mcp/eval_ci_check.mjs',
    'docs/OPEN_COGNITION_ENGINE.md',
    'docs/MCP_CONNECTOR_GUIDE.md',
    'docs/PRIVACY_AND_SAFETY.md',
    'examples/mcp/claude_desktop_config.example.json',
    'examples/mcp/streamable_http_client.example.json',
    'examples/mcp/smoke_mcp_client.mjs'
  ];
  for (const rel of dxFiles) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `missing dx file: ${rel}`);
    const content = fs.readFileSync(abs, 'utf8');
    assert.ok(!/纺锤|spindle/i.test(content), `${rel} contains forbidden word`);
    assert.ok(!/oc_sk_[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}/.test(content), `${rel} leaked key-like pattern`);
  }
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'examples/mcp/smoke_mcp_client.mjs')]);

  // HTTP MCP：验证 XZY_MCP_LEGACY_TOOLS=1 (16 工具)、engine 资源读取、4 prompts 与 evaluate_relationship_change 跨租户 -32003
  const prevRoot = process.env.XZY_DATA_ROOT;
  const prevLegacy = process.env.XZY_MCP_LEGACY_TOOLS;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xzy-v11-cog-'));
  process.env.XZY_DATA_ROOT = tmpRoot;
  process.env.XZY_MCP_LEGACY_TOOLS = '1';
  let server;
  try {
    const { handleMcpHttp } = await import('./server/mcp_http.mjs');
    const { createOrAppendSession } = await import('./server/auth_store.mjs');
    const rDir = path.join(tmpRoot, 'reports');
    fs.mkdirSync(rDir, { recursive: true });
    fs.writeFileSync(path.join(rDir, 'r_alice_chg.json'), JSON.stringify({
      id: 'r_alice_chg', ownerId: 'alice', title: 'Alice Change', status: 'completed', progress: 100, stages: [], breaches: [], markdownReport: 'alice report'
    }));
    const aliceSess = createOrAppendSession({ ownerId: 'alice', sessionId: 'sess_a_chg', userMessage: 'm', assistantMessage: 'a' });

    const readJsonBody = req => new Promise((resolve, reject) => {
      let raw = '';
      req.on('data', c => { raw += c; });
      req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
    const sendJson = (res, code, obj) => {
      const buf = Buffer.from(JSON.stringify(obj), 'utf8');
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length });
      res.end(buf);
    };
    server = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      handleMcpHttp(req, res, u, { readJsonBody, sendJson }).then(ok => {
        if (!ok) sendJson(res, 404, { error: 'not_found' });
      }).catch(e => sendJson(res, 500, { error: String(e) }));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const issue = async userId => (await (await fetch(`${base}/api/mcp/tokens`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, label: userId })
    })).json()).token;
    const tokA = await issue('alice');
    const tokB = await issue('bob');
    const rpc = (tok, method, params = {}, id = 1) => fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
    }).then(r => r.json());

    const legacyList = await rpc(tokA, 'tools/list');
    assert.equal(legacyList.result?.tools?.length, 16, 'XZY_MCP_LEGACY_TOOLS=1 must expose 6 + 10 = 16 tools');

    const ethicsRes = await rpc(tokA, 'resources/read', { uri: 'xuzhiyan://engine/ethics' });
    assert.ok(JSON.stringify(ethicsRes.result).includes('事实与推断分离'), 'ethics resource content missing');
    const fwRes = await rpc(tokA, 'resources/read', { uri: 'xuzhiyan://engine/framework' });
    assert.ok(JSON.stringify(fwRes.result).includes('evaluate_relationship_change'), 'framework resource content missing');

    for (const pn of ['xuzhiyan_relation_intake', 'xuzhiyan_conflict_debrief', 'xuzhiyan_decision_review', 'xuzhiyan_change_checkin']) {
      const gp = await rpc(tokA, 'prompts/get', { name: pn, arguments: { situation: '反复争执' } });
      assert.ok((gp.result?.messages?.length || 0) >= 1, `prompt ${pn} get failed`);
    }

    const denyReportIds = await rpc(tokB, 'tools/call', {
      name: 'evaluate_relationship_change',
      arguments: { currentSituation: '最近半年好像好了一点', reportIds: ['r_alice_chg'] }
    });
    assert.equal(denyReportIds.error?.code, -32003, 'bob must not reference alice reportId');

    const denySessIds = await rpc(tokB, 'tools/call', {
      name: 'evaluate_relationship_change',
      arguments: { currentSituation: '最近半年好像好了一点', sessionIds: [aliceSess.id] }
    });
    assert.equal(denySessIds.error?.code, -32003, 'bob must not reference alice sessionId');

    const listGen = await rpc(tokA, 'tools/call', {
      name: 'generate_relationship_report',
      arguments: { action: 'list', limit: 10 }
    });
    assert.ok(listGen.result?.content?.[0]?.text.includes('r_alice_chg'), 'generate_relationship_report list failed');

    // Wave 2: 设值 XZY_MCP_ADMIN_SECRET 后 loopback 无头必返 403；跨端口 Origin 必返 403
    const prevAdminSecret = process.env.XZY_MCP_ADMIN_SECRET;
    process.env.XZY_MCP_ADMIN_SECRET = 'wave2-test-admin-secret-value';
    try {
      const noHdr = await fetch(`${base}/api/mcp/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'attacker', label: 'no-secret' })
      });
      assert.equal(noHdr.status, 403, 'loopback without x-admin-secret must be 403 when secret is configured');
      const crossOrig = await fetch(`${base}/api/mcp/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-secret': 'wave2-test-admin-secret-value', Origin: 'http://localhost:3000' },
        body: JSON.stringify({ userId: 'attacker', label: 'cross-port' })
      });
      assert.equal(crossOrig.status, 403, 'cross-port Origin must be 403');
    } finally {
      if (prevAdminSecret === undefined) delete process.env.XZY_MCP_ADMIN_SECRET;
      else process.env.XZY_MCP_ADMIN_SECRET = prevAdminSecret;
    }

    console.log(`PASS 12/12: 开源情感认知引擎与评测套件(6伦理/6框架/Wave2绕过&强鉴权/docs+examples/eval ${evalRes.passedCases}/${evalRes.totalCases} avg=${evalRes.averageScore}/16工具兼容/engine资源/4提示词/跨租户拦截)`);
  } finally {
    if (server) await new Promise(r => server.close(r));
    if (prevRoot === undefined) delete process.env.XZY_DATA_ROOT;
    else process.env.XZY_DATA_ROOT = prevRoot;
    if (prevLegacy === undefined) delete process.env.XZY_MCP_LEGACY_TOOLS;
    else process.env.XZY_MCP_LEGACY_TOOLS = prevLegacy;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

(async () => {
  const data = testForbiddenAndDataIntegrity();
  await testBloodWasmKernel(data);
  testEngineFallback(data);
  await testAppAndSSE();
  await testMcpServerStdio();
  await testAutoUpdaterOffline();
  await testLlmClientOffline();
  await testRemoteMcpMultiTenant();
  await testVisualReportRendererOffline();
  await testMcpV2FullAndIsolation();
  await testAnalyzerE2EAndGuards();
  await testCognitionEngineAndEvalSuite();
  if (process.argv.includes('--live')) {
    await testRealBackendLive();
  }
  console.log(process.argv.includes('--live') ? 'ALL 13 VERIFY GATES PASSED' : 'ALL 12 VERIFY GATES PASSED');
})().catch(err => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
