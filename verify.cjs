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
  console.log(`PASS 1/5: 禁词/隐私/密钥门禁 + 100% 全量数据(${data.nodes.length} 节点 / ${data.links.length / 3} 边)`);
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
  console.log(`PASS 2/5: Blood WASM 真内核(投影 ${projMs.toFixed(2)}ms / 16,637边BFS ${traceMs.toFixed(2)}ms / 三值逻辑 PASS)`);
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
  console.log(`PASS 3/5: 渲染引擎契约(全量 ${frame.nodeCount}/${frame.edgeCount} / 零渐变 / 阻尼 / 光浪 / 因果溯源 ${trace.nodeIds.length} 点)`);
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
        return { ok: true, status: 200, json: async () => ({ ok: true, version: '3.2.3', stats: { nodeCount: 5043, edgeCount: 16637 } }) };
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
  console.log('PASS 4/5: 前端 SSE 逐字节 UTF-8 / CRLF / CORS 白名单头 / 星图联动');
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
            const tools = responses[1].result?.tools || [];
            assert.equal(tools.length, 7, `expected 7 MCP tools, got ${tools.length}`);
            const tracePayload = JSON.parse(responses[2].result.content[0].text);
            assert.equal(tracePayload.usedWasm, true, 'MCP trace tool should use Blood WASM');
            assert.equal(tracePayload.graphScale.nodes, 5043);
            assert.equal(tracePayload.graphScale.edges, 16637);
            console.log(`PASS 5/8: MCP Server stdio(7 工具 / Blood WASM 实时溯源 ${tracePayload.matchedClaims.length} 命题 + ${tracePayload.matchedAxiomNodes.length} 节点)`);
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

  // 1. 开关检查
  assert.equal(mod.isAutoUpdateDisabled({ XZY_NO_AUTO_UPDATE: '1' }), true);
  assert.equal(mod.isAutoUpdateDisabled({ XZY_NO_AUTO_UPDATE: 'true' }), true);
  assert.equal(mod.isAutoUpdateDisabled({}), false);

  // 2. 排他锁互斥与过期回收
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xzy-upd-test-'));
  try {
    const lockDir = path.join(tmpDir, 'data');
    const l1 = mod.tryAcquireUpdateLock(lockDir, 60_000);
    assert.equal(l1.ok, true, 'first lock acquire should succeed');
    const l2 = mod.tryAcquireUpdateLock(lockDir, 60_000);
    assert.equal(l2.ok, false, 'concurrent lock acquire must fail');
    l1.release();
    const l3 = mod.tryAcquireUpdateLock(lockDir, 60_000);
    assert.equal(l3.ok, true, 'lock after release should succeed');
    // 模拟过期锁回收
    const past = new Date(Date.now() - 10 * 60_000);
    fs.utimesSync(l3.lockFile, past, past);
    const l4 = mod.tryAcquireUpdateLock(lockDir, 5 * 60_000);
    assert.equal(l4.ok, true, 'expired lock should be reclaimed');
    l4.release();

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
    const baseEntries = [
      ['xuzhiyan-web-main/index.html', validHtml],
      ['xuzhiyan-web-main/app.js', Buffer.from('// updated app\n')],
      ['xuzhiyan-web-main/graph_engine.js', Buffer.from('// engine\n')],
      ['xuzhiyan-web-main/graph_data.js', Buffer.from('// data\n')],
      ['xuzhiyan-web-main/graph_kernel.wasm', validWasm],
      ['xuzhiyan-web-main/server/report_server.mjs', Buffer.from('// server\n')],
      ['xuzhiyan-web-main/server/auto_update.mjs', Buffer.from('// updater\n')],
      ['xuzhiyan-web-main/version.json', Buffer.from(JSON.stringify({ version: '1.0.1' }))],
      ['xuzhiyan-web-main/data/reports/keep.json', Buffer.from('{"evil":true}')],
      ['xuzhiyan-web-main/.env', Buffer.from('BAD=1')]
    ];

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

    // 3c. 路径穿越必须拒绝
    const travEntries = [...baseEntries, ['xuzhiyan-web-main/../../escape.txt', Buffer.from('pwn')]];
    assert.throws(
      () => mod.applyArchiveToRoot(buildTarGz(travEntries), tmpDir, { sha: 'bad3' }),
      /路径穿越|越界/
    );

    // 3d. 合法包原子替换 + 保护本地 data/reports 与 .env
    fs.mkdirSync(path.join(tmpDir, 'data', 'reports'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'data', 'reports', 'keep.json'), '{"mine":true}');
    fs.writeFileSync(path.join(tmpDir, '.env'), 'MINE=1');

    const res = mod.applyArchiveToRoot(buildTarGz(baseEntries), tmpDir, { sha: 'abc1234567890', version: '1.0.1' });
    assert.equal(res.written, 8);
    assert.equal(res.version, '1.0.1');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'app.js'), 'utf8'), '// updated app\n');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'data', 'reports', 'keep.json'), 'utf8'), '{"mine":true}');
    assert.equal(fs.readFileSync(path.join(tmpDir, '.env'), 'utf8'), 'MINE=1');
    const installed = JSON.parse(fs.readFileSync(path.join(tmpDir, 'data', 'installed_version.json'), 'utf8'));
    assert.equal(installed.sha, 'abc1234567890');
    console.log('PASS 6/6: 自动更新安全门禁(开关/排他锁与过期回收/缺文件&坏魔数&路径穿越拦截/保护 data & .env)');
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
    extraBody: { top_p: 0.9, model: 'override-model' },
    systemPrompt: 'extra sys',
    systemPromptMode: 'replace'
  }, { stream: true });
  assert.equal(rOpenai.headers['Authorization'], 'Bearer override');
  assert.equal(rOpenai.headers['X-Custom'], 'yes');
  assert.equal(rOpenai.body.model, 'override-model');
  assert.equal(rOpenai.body.top_p, 0.9);
  assert.equal(rOpenai.body.reasoning_effort, 'high');
  assert.equal(rOpenai.body.messages[0].content, 'extra sys');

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

  console.log('PASS 7/7: 统一接口与多协议门禁(默认官方/历史清洗/4协议补全/鉴权/请求头与Body自由覆盖)');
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

    // 4. alice 初始化 + 列出 7 个工具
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
    assert.equal(listRes.result?.tools?.length, 7, 'remote /mcp must expose 7 tools');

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

    console.log('PASS 8/8: 远程多租户 Streamable HTTP MCP(401鉴权/OAuth发现/7工具/防会话劫持/防跨租户越权读写)');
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
  assert.equal(health.advisorBackend?.ready, true, 'real v3.2.3 advisorBackend not ready');
  assert.equal(health.advisorBackend?.version, '3.2.3', 'expected v3.2.3');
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
  console.log(`PASS 6/6: 真实许知言 v3.2.3 内核联调(BGE-Large ONNX / 6,002 文章 / 40,715 Blood 路径 / 直查 + 深度流式零协议泄漏)`);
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
  if (process.argv.includes('--live')) {
    await testRealBackendLive();
  }
  console.log(process.argv.includes('--live') ? 'ALL 9 VERIFY GATES PASSED' : 'ALL 8 VERIFY GATES PASSED');
})().catch(err => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
