// 只读公开知识图谱与 Blood WASM 因果溯源索引（严禁访问 private/ 或泄露会员文章）
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const { loadXzyBloodKernel } = require(path.join(WEB_ROOT, 'graph_kernel_loader.js'));

const DATA_DIR = (process.env.XZY_DATA_DIR || '').trim();
const CLAIMS_PATH = (process.env.XZY_CLAIMS_PATH || '').trim();

const DOMAIN_LABELS = {
  self: '与自己',
  relatives: '与亲族',
  friends: '与友人',
  collaborators: '与合作者',
  society: '与社会',
  nature: '与自然',
  others: '与其它'
};

function sanitizeText(s) {
  return String(s || '')
    .replace(/纺锤|spindle/gi, '知识星图')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeQuery(q) {
  const s = String(q || '').toLowerCase();
  const terms = new Set();
  for (const m of s.matchAll(/[a-z0-9_]{2,}|[\u4e00-\u9fa5]{2,}/g)) {
    const w = m[0];
    terms.add(w);
    if (/^[\u4e00-\u9fa5]+$/.test(w) && w.length > 2) {
      for (let i = 0; i <= w.length - 2; i++) terms.add(w.slice(i, i + 2));
    }
  }
  return Array.from(terms).slice(0, 64);
}

let cachedPromise = null;

export function getKnowledgeIndex() {
  if (cachedPromise) return cachedPromise;
  cachedPromise = (async () => {
    const graphPath = DATA_DIR ? path.join(DATA_DIR, 'graph.json.gz') : '';
    const pubPath = DATA_DIR ? path.join(DATA_DIR, 'public.json.gz') : '';
    const srcMapPath = DATA_DIR ? path.join(DATA_DIR, 'indices', 'source_map.json') : '';
    const hasExternalDb = Boolean(
      DATA_DIR &&
      fs.existsSync(graphPath) &&
      fs.existsSync(pubPath) &&
      fs.existsSync(srcMapPath)
    );

    let nodes = [];
    const idToIdx = new Map();
    let validEdges = [];
    let claims = [];
    let domains = [];

    if (hasExternalDb) {
      const g = JSON.parse(zlib.gunzipSync(fs.readFileSync(graphPath)).toString('utf8'));
      const pub = JSON.parse(zlib.gunzipSync(fs.readFileSync(pubPath)).toString('utf8'));
      const srcMap = JSON.parse(fs.readFileSync(srcMapPath, 'utf8'));

      const pubZIds = new Set();
      for (const [z, info] of Object.entries(srcMap)) {
        const doc = String(info?.doc || '');
        if (doc.startsWith('answers_') && Object.prototype.hasOwnProperty.call(pub, doc)) {
          pubZIds.add(z);
        }
      }

      const rawNodes = g.nodes || [];
      const rawLinks = g.links || [];
      const tree = g.tree || {};
      const sources = g.sources || {};
      domains = g.domains || [];
      const domainSet = new Set(domains);

      function findDomainTitle(n) {
        let cur = n.scene || n.situ || (n.source && sources[n.source] ? sources[n.source][1] : null);
        for (let guard = 0; guard < 10 && cur && tree[cur]; guard++) {
          const t = tree[cur];
          if (t.depth === 1 || !t.parent) break;
          cur = t.parent;
        }
        if (cur && domainSet.has(cur)) return DOMAIN_LABELS[cur] || cur;
        return '';
      }

      for (let i = 0; i < rawNodes.length; i++) {
        const n = rawNodes[i];
        const id = n.id;
        const isNonPublic = (
          (n.type === '文章' && n.source && !pubZIds.has(n.source)) ||
          String(id).includes('articles_sw_') ||
          String(n.title || '').includes('articles_sw_')
        );
        const title = isNonPublic ? '研读节点' : sanitizeText(n.title || id);
        const claim = isNonPublic ? '' : sanitizeText(n.claim || '').slice(0, 260);
        const scope = isNonPublic ? '' : sanitizeText(n.scope || '').slice(0, 180);
        const limit = isNonPublic ? '' : sanitizeText(n.limit || '').slice(0, 180);
        const domain = findDomainTitle(n);
        const searchBlob = `${id} ${title} ${claim} ${scope} ${domain}`.toLowerCase();
        idToIdx.set(id, i);
        nodes.push({
          idx: i,
          id,
          layer: n.layer || 'situ',
          type: n.type || '推论',
          uses: Number(n.uses || 0),
          reach: Number(n.reach || 0),
          domain,
          title,
          claim,
          scope,
          limit,
          isPublic: !isNonPublic,
          searchBlob
        });
      }

      for (const e of rawLinks) {
        const si = idToIdx.get(e.s);
        const ti = idToIdx.get(e.t);
        if (si === undefined || ti === undefined || si === ti) continue;
        validEdges.push([si, ti, String(e.k || '')]);
      }

      if (CLAIMS_PATH && fs.existsSync(CLAIMS_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(CLAIMS_PATH, 'utf8'));
        const list = Array.isArray(parsed) ? parsed : (parsed.claims || []);
        claims = list.map(c => ({
          id: String(c.id || ''),
          label: sanitizeText(c.label || ''),
          statement: sanitizeText(c.statement || ''),
          scope: sanitizeText(c.scope || ''),
          method: sanitizeText(c.method || ''),
          counter: sanitizeText(c.counter || ''),
          category: sanitizeText(c.category || ''),
          sub: sanitizeText(c.sub || ''),
          searchBlob: `${c.id || ''} ${c.label || ''} ${c.statement || ''} ${c.method || ''} ${c.counter || ''} ${c.category || ''}`.toLowerCase()
        }));
      }
    } else {
      // 便携独立模式：直接从仓库自带 graph_data.js 加载全量 5,043 节点 / 16,637 关系与命题
      const box = { window: {} };
      vm.runInNewContext(fs.readFileSync(path.join(WEB_ROOT, 'graph_data.js'), 'utf8'), box);
      const gd = box.window.XZY_GRAPH_DATA || {};
      const meta = gd.meta || {};
      const layers = (meta.layers || []).map(l => l.key);
      const types = meta.types || [];
      domains = (meta.domains || []).map(d => d.id);
      const domainNames = (meta.domains || []).map(d => d.title);
      const rawNodes = gd.nodes || [];
      const packedLinks = gd.links || [];

      for (let i = 0; i < rawNodes.length; i++) {
        const arr = rawNodes[i];
        const id = String(arr[0] || `N${i}`);
        const layer = layers[arr[1]] || 'situ';
        const type = types[arr[2]] || '推论';
        const isPublic = Boolean(arr[3]);
        const uses = Number(arr[4] || 0);
        const domIdx = Number(arr[9]);
        const domain = domainNames[domIdx] || '';
        const title = isPublic ? sanitizeText(arr[8] || id) : '研读节点';
        const searchBlob = `${id} ${title} ${domain} ${layer} ${type}`.toLowerCase();
        idToIdx.set(id, i);
        nodes.push({
          idx: i,
          id,
          layer,
          type,
          uses,
          reach: 0,
          domain,
          title,
          claim: isPublic ? title : '',
          scope: '',
          limit: '',
          isPublic,
          searchBlob
        });
      }

      for (let i = 0; i + 2 < packedLinks.length; i += 3) {
        const si = packedLinks[i];
        const ti = packedLinks[i + 1];
        if (si < 0 || ti < 0 || si >= nodes.length || ti >= nodes.length || si === ti) continue;
        validEdges.push([si, ti, String(packedLinks[i + 2] ?? '')]);
      }

      const rawClaims = Array.isArray(gd.claims) ? gd.claims : [];
      claims = rawClaims.map(c => {
        if (Array.isArray(c)) {
          const id = String(c[0] || '');
          const label = sanitizeText(c[1] || '');
          const statement = sanitizeText(c[2] || '');
          return {
            id,
            label,
            statement,
            scope: '',
            method: '',
            counter: '',
            category: '',
            sub: '',
            searchBlob: `${id} ${label} ${statement}`.toLowerCase()
          };
        }
        return {
          id: String(c.id || ''),
          label: sanitizeText(c.label || ''),
          statement: sanitizeText(c.statement || ''),
          scope: sanitizeText(c.scope || ''),
          method: sanitizeText(c.method || ''),
          counter: sanitizeText(c.counter || ''),
          category: sanitizeText(c.category || ''),
          sub: sanitizeText(c.sub || ''),
          searchBlob: `${c.id || ''} ${c.label || ''} ${c.statement || ''} ${c.method || ''} ${c.counter || ''} ${c.category || ''}`.toLowerCase()
        };
      });
    }

    // 构建全量双向 CSR 邻接表（覆盖全部 16,637 条关系边）
    const N = nodes.length;
    const deg = new Uint32Array(N);
    for (const [si, ti] of validEdges) {
      deg[si]++;
      deg[ti]++;
    }
    const rowPtr = new Uint32Array(N + 1);
    for (let i = 0; i < N; i++) rowPtr[i + 1] = rowPtr[i] + deg[i];
    const colIdx = new Uint32Array(rowPtr[N]);
    const cursor = rowPtr.slice(0, N);
    for (const [si, ti] of validEdges) {
      colIdx[cursor[si]++] = ti;
      colIdx[cursor[ti]++] = si;
    }

    let kernel = null;
    try {
      kernel = await loadXzyBloodKernel();
    } catch (err) {
      console.error('[kb_index] Blood WASM unavailable, fallback to JS BFS:', err.message);
    }

    function searchPublicKnowledge(query, topK = 8) {
      const terms = tokenizeQuery(query);
      const nodeScores = [];
      for (const n of nodes) {
        if (!n.isPublic || (!n.claim && n.layer !== 'centre')) continue;
        let score = 0;
        for (const t of terms) {
          if (n.searchBlob.includes(t)) {
            score += t.length >= 3 ? 3.5 : 1.2;
            if (n.title.toLowerCase().includes(t)) score += 2.5;
          }
        }
        if (score > 0) {
          if (n.layer === 'centre' || n.layer === 'root' || n.layer === 'up') score += 1.4;
          score += Math.min(2.0, Math.sqrt(n.uses) * 0.25);
          nodeScores.push({ score, node: n });
        }
      }
      nodeScores.sort((a, b) => b.score - a.score);

      const claimScores = [];
      for (const c of claims) {
        let score = 0;
        for (const t of terms) {
          if (c.searchBlob.includes(t)) {
            score += t.length >= 3 ? 4.0 : 1.3;
            if (c.label.toLowerCase().includes(t)) score += 3.0;
          }
        }
        if (score > 0) claimScores.push({ score, claim: c });
      }
      claimScores.sort((a, b) => b.score - a.score);

      return {
        nodes: nodeScores.slice(0, topK).map(({ score, node }) => ({
          id: node.id,
          layer: node.layer,
          type: node.type,
          domain: node.domain,
          title: node.title,
          claim: node.claim,
          scope: node.scope,
          limit: node.limit,
          score: Number(score.toFixed(2))
        })),
        claims: claimScores.slice(0, Math.min(topK, 6)).map(({ score, claim }) => ({
          id: claim.id,
          label: claim.label,
          statement: claim.statement,
          method: claim.method,
          counter: claim.counter,
          category: claim.category,
          score: Number(score.toFixed(2))
        }))
      };
    }

    function jsBfs(seedArr, maxDepth, maxVisited) {
      const dist = new Int32Array(N).fill(-1);
      const parent = new Int32Array(N).fill(-1);
      const q = new Uint32Array(N);
      let head = 0, tail = 0, visited = 0;
      for (const u of seedArr) {
        if (u < N && dist[u] < 0 && visited < maxVisited) {
          dist[u] = 0;
          q[tail++] = u;
          visited++;
        }
      }
      while (head < tail && visited < maxVisited) {
        const cur = q[head++];
        const d = dist[cur];
        if (d >= maxDepth) continue;
        for (let e = rowPtr[cur]; e < rowPtr[cur + 1] && visited < maxVisited; e++) {
          const nb = colIdx[e];
          if (dist[nb] < 0) {
            dist[nb] = d + 1;
            parent[nb] = cur;
            q[tail++] = nb;
            visited++;
          }
        }
      }
      return { visited, dist, parent };
    }

    function traceCausalPaths(seedIds, maxDepth = 3, maxVisited = 64) {
      const seedIndices = [];
      for (const id of seedIds || []) {
        const idx = idToIdx.get(id);
        if (idx !== undefined) seedIndices.push(idx);
      }
      if (!seedIndices.length && idToIdx.has('W')) seedIndices.push(idToIdx.get('W'));
      const seedU32 = Uint32Array.from(seedIndices);
      const depth = Math.max(1, Math.min(5, Number(maxDepth) || 3));
      const limit = Math.max(8, Math.min(200, Number(maxVisited) || 64));

      const usedWasm = Boolean(kernel && kernel.ready);
      const res = usedWasm
        ? kernel.trace(rowPtr, colIdx, N, seedU32, depth, limit)
        : jsBfs(seedU32, depth, limit);

      const tracedNodes = [];
      const edgePairs = [];
      const byLayer = {};
      for (let i = 0; i < N; i++) {
        const d = res.dist[i];
        if (d < 0) continue;
        const n = nodes[i];
        byLayer[n.layer] = (byLayer[n.layer] || 0) + 1;
        tracedNodes.push({
          id: n.id,
          layer: n.layer,
          type: n.type,
          domain: n.domain,
          title: n.title,
          claim: n.claim,
          depth: d
        });
        const p = res.parent[i];
        if (p >= 0) edgePairs.push([nodes[p].id, n.id]);
      }
      tracedNodes.sort((a, b) => a.depth - b.depth);
      const reachesCore = tracedNodes.some(x => x.id === 'W' || x.layer === 'centre' || x.layer === 'root');
      return {
        usedWasm,
        nodeCount: N,
        edgeCount: validEdges.length,
        seedIds: seedIndices.map(i => nodes[i].id),
        visitedCount: res.visited,
        reachesCore,
        byLayer,
        nodes: tracedNodes,
        edgePairs
      };
    }

    return {
      stats: {
        nodeCount: N,
        edgeCount: validEdges.length,
        claimCount: claims.length,
        wasmReady: Boolean(kernel && kernel.ready),
        domains: domains.map(d => DOMAIN_LABELS[d] || d)
      },
      searchPublicKnowledge,
      traceCausalPaths,
      getNodeById: id => {
        const idx = idToIdx.get(id);
        return idx === undefined ? null : nodes[idx];
      }
    };
  })();
  return cachedPromise;
}
