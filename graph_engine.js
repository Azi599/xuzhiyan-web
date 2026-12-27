/* 许知言 · 知识星图渲染引擎
 * 星辰光雕立体形态（宽阔薄荷青底座 · 蔚蓝悬浮中盘 · 香槟金收腰星核与横贯流光 · 湛蓝双曲上锥与星冠）
 * WebGL2 正常 Alpha 抗糊白 + Blood WASM 内核 + 全自由四元数 360° 球面旋转 + 俯视七枝素问树图彩蛋
 */
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const MAX_TRACE = 140;
  const LAYER_KEYS = ['situ', 'down', 'world', 'centre', 'root', 'up'];
  const LAYER_HEX = ['#48f2d4', '#58b8ff', '#8eb6ff', '#ffe29a', '#cfe8ff', '#4da2ff'];

  // 配色严格对齐参考星图光雕：薄荷青 / 冰青 / 天蓝 / 宝石蓝 / 霜白 / 香槟金
  const C_WHITE_GOLD = [1.00, 0.96, 0.82];
  const C_AMBER      = [0.95, 0.76, 0.44];
  const C_TEAL       = [0.24, 0.93, 0.82];
  const C_MINT       = [0.48, 0.98, 0.90];
  const C_CYAN       = [0.36, 0.86, 1.00];
  const C_BLUE       = [0.36, 0.68, 1.00];
  const C_SAPPHIRE   = [0.26, 0.56, 0.98];
  const C_FROST      = [0.80, 0.91, 1.00];

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const hash1 = n => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  };
  const mixRgb = (a, b, t) => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];

  // ===== 单位四元数工具（无万向节死锁，支持 360° 全自由旋转） =====
  const qNorm = q => {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  };
  const qMul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
  const qAxisAngle = (ax, ay, az, angle) => {
    const h = angle * 0.5;
    const s = Math.sin(h);
    const l = Math.hypot(ax, ay, az) || 1;
    return [(ax / l) * s, (ay / l) * s, (az / l) * s, Math.cos(h)];
  };
  const qFromYawPitchRoll = (yaw, pitch, roll = 0) => {
    const qY = qAxisAngle(0, 1, 0, yaw);
    const qX = qAxisAngle(1, 0, 0, pitch);
    const qZ = qAxisAngle(0, 0, 1, roll);
    return qNorm(qMul(qZ, qMul(qX, qY)));
  };
  const qSlerp = (a, b, t) => {
    let bx = b[0], by = b[1], bz = b[2], bw = b[3];
    let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (dot < 0) { dot = -dot; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    if (dot > 0.9995) {
      return qNorm([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
    }
    const th0 = Math.acos(clamp(dot, -1, 1));
    const th = th0 * t;
    const sin0 = Math.sin(th0);
    const s0 = Math.cos(th) - (dot * Math.sin(th)) / sin0;
    const s1 = Math.sin(th) / sin0;
    return [a[0] * s0 + bx * s1, a[1] * s0 + by * s1, a[2] * s0 + bz * s1, a[3] * s0 + bw * s1];
  };
  const qToMat3 = (q, out) => {
    const [x, y, z, w] = q;
    const xx = x * x, yy = y * y, zz = z * z;
    const xy = x * y, xz = x * z, yz = y * z;
    const wx = w * x, wy = w * y, wz = w * z;
    out[0] = 1 - 2 * (yy + zz); out[1] = 2 * (xy - wz);     out[2] = 2 * (xz + wy);
    out[3] = 2 * (xy + wz);     out[4] = 1 - 2 * (xx + zz); out[5] = 2 * (yz - wx);
    out[6] = 2 * (xz - wy);     out[7] = 2 * (yz + wx);     out[8] = 1 - 2 * (xx + yy);
    return out;
  };
  const qDot = (a, b) => Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);

  // 轻盈光雕丝线：柔美双曲纵向经纬流线 + 极细星盘外环（俯视时柔和淡出）
  function buildSculptureLines() {
    const ribVerts = [];
    const ringVerts = [];
    const pushSeg = (arr, p1, p2, c1, a1, c2, a2) => {
      arr.push(p1[0], p1[1], p1[2], c1[0], c1[1], c1[2], a1);
      arr.push(p2[0], p2[1], p2[2], c2[0], c2[1], c2[2], a2);
    };
    const cyl = (r, a, y) => [Math.cos(a) * r, y, Math.sin(a) * r];

    // 1. 42 条丝绸感双曲母线：底盘薄荷青 -> 下腰天蓝 -> 收腰香槟金 -> 顶部湛蓝星冠
    const ribCount = 42;
    const steps = 20;
    for (let i = 0; i < ribCount; i++) {
      const baseA = (i / ribCount) * TAU + (hash1(i * 3.7) - 0.5) * 0.06;
      const twist = (hash1(i * 7.1) - 0.5) * 0.34;
      const bold = i % 3 === 0;
      const rBot = 0.72 + hash1(i * 2.3) * 0.32;
      const rTop = 0.58 + hash1(i * 5.9) * 0.28;
      const waistR = 0.09 + hash1(i * 1.9) * 0.14;
      for (let s = 0; s < steps; s++) {
        const u0 = s / steps;
        const u1 = (s + 1) / steps;
        const sample = u => {
          const y = lerp(-0.82, 0.80, u);
          const absY = Math.abs(y);
          const rEnd = y < 0 ? rBot : rTop;
          const r = waistR + (rEnd - waistR) * Math.pow(absY / 0.82, 1.48);
          const a = baseA + twist * (y / 0.82);
          let col;
          if (y < -0.35) col = mixRgb(C_TEAL, C_CYAN, (y + 0.82) / 0.47);
          else if (y < 0.0) col = mixRgb(C_CYAN, C_AMBER, (y + 0.35) / 0.35);
          else if (y < 0.34) col = mixRgb(C_AMBER, C_BLUE, y / 0.34);
          else col = mixRgb(C_BLUE, C_FROST, (y - 0.34) / 0.46);
          const midBoost = Math.exp(-Math.pow(y * 3.1, 2));
          const alpha = (bold ? 0.28 : 0.16) * (0.75 + 0.68 * midBoost);
          return { p: cyl(r, a, y), col, alpha };
        };
        const a0 = sample(u0), a1 = sample(u1);
        pushSeg(ribVerts, a0.p, a1.p, a0.col, a0.alpha, a1.col, a1.alpha);
      }
    }

    // 2. 极细水平轨道光环（对齐参考图的三层星盘边缘）
    const ringSpecs = [
      { r: 1.07, y: -0.82, col: C_TEAL, a: 0.42 },
      { r: 1.01, y: -0.82, col: C_MINT, a: 0.26 },
      { r: 0.74, y: -0.43, col: C_CYAN, a: 0.36 },
      { r: 0.88, y: 0.80,  col: C_BLUE, a: 0.34 },
      { r: 0.81, y: 0.80,  col: C_FROST, a: 0.20 }
    ];
    for (const sp of ringSpecs) {
      const segs = 128;
      for (let i = 0; i < segs; i++) {
        const t0 = (i / segs) * TAU;
        const t1 = ((i + 1) / segs) * TAU;
        pushSeg(ringVerts, cyl(sp.r, t0, sp.y), cyl(sp.r, t1, sp.y), sp.col, sp.a, sp.col, sp.a);
      }
    }

    return {
      ribData: new Float32Array(ribVerts),
      ringData: new Float32Array(ringVerts)
    };
  }

  // 俯视七枝素问树图细光脉（仅在俯视/接近俯视时柔和浮现）
  function buildSuwenTreeLines(domains) {
    const verts = [];
    const pushSeg = (p1, p2, c, a) => {
      verts.push(p1[0], p1[1], p1[2], c[0], c[1], c[2], a);
      verts.push(p2[0], p2[1], p2[2], c[0], c[1], c[2], a);
    };
    const cyl = (r, a) => [Math.cos(a) * r, -0.82, Math.sin(a) * r];

    // 3 道素问正圆刻度环（柔亮通透，俯视外圈星点与轨道清晰可辨）
    for (const [r, c, a] of [[0.30, C_AMBER, 0.56], [0.64, C_CYAN, 0.50], [0.98, C_TEAL, 0.72]]) {
      const segs = 112;
      for (let i = 0; i < segs; i++) {
        const t0 = (i / segs) * TAU, t1 = ((i + 1) / segs) * TAU;
        pushSeg(cyl(r, t0), cyl(r, t1), c, a);
      }
    }
    // 7 大主枝、对称分杈与外环端点引导短刻度
    for (const d of domains) {
      const ang = Number(d.angle) || 0;
      pushSeg(cyl(0.06, ang), cyl(0.98, ang), C_MINT, 0.74);
      pushSeg(cyl(0.98, ang), cyl(1.035, ang), C_MINT, 0.86);
      for (const side of [-1, 1]) {
        pushSeg(cyl(0.42, ang), cyl(0.76, ang + side * 0.16), C_CYAN, 0.48);
        pushSeg(cyl(0.68, ang), cyl(0.94, ang + side * 0.22), C_TEAL, 0.42);
      }
    }
    return new Float32Array(verts);
  }

  // 构建 140 颗深空远景星尘
  function buildBgStars(count) {
    const arr = new Array(count);
    for (let i = 0; i < count; i++) {
      arr[i] = {
        u: hash1(i * 11.3 + 0.7),
        v: hash1(i * 17.9 + 2.3),
        r: 0.55 + hash1(i * 5.7) * 1.15,
        a: 0.10 + hash1(i * 9.1) * 0.26,
        ph: hash1(i * 7.7) * TAU,
        sp: 0.35 + hash1(i * 3.3) * 0.9,
        cool: hash1(i * 13.1) > 0.28
      };
    }
    return arr;
  }

  // 构建全量 5,043 颗节点的星辰光雕几何（兼顾经典斜视四层光雕 + 俯视七枝素问树图）
  function buildStarGeometry(nodes, domains) {
    const N = nodes.length;
    const xyz = new Float32Array(N * 3);
    const colors = new Float32Array(N * 3);
    const baseSize = new Float32Array(N);
    const layerArr = new Uint8Array(N);
    const isMajor = new Uint8Array(N);
    const idToIdx = new Map();
    const layersBucket = [[], [], [], [], [], []];

    const layerTotals = [0, 0, 0, 0, 0, 0];
    const layerCount = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < N; i++) {
      const li = clamp(nodes[i][1] | 0, 0, 5);
      layerTotals[li]++;
      idToIdx.set(String(nodes[i][0]), i);
    }

    const domAngles = (domains && domains.length ? domains : [
      { angle: 0.18 }, { angle: 1.0776 }, { angle: 1.9752 },
      { angle: 2.8728 }, { angle: 3.7704 }, { angle: 4.668 }, { angle: 5.5656 }
    ]).map(d => Number(d.angle) || 0);

    let coreIdx = 0;
    for (let i = 0; i < N; i++) {
      const row = nodes[i];
      const id = String(row[0]);
      const li = clamp(row[1] | 0, 0, 5);
      const ti = row[2] | 0;
      const uses = Math.max(0, Number(row[3]) || 0);
      const k = layerCount[li]++;
      const tot = Math.max(1, layerTotals[li]);
      layerArr[i] = li;
      layersBucket[li].push(i);

      const h1 = hash1(i * 1.37 + 0.13);
      const h2 = hash1(i * 2.91 + 1.73);
      const h3 = hash1(i * 4.19 + 3.11);

      const rawAng = Number(row[5]);
      // 部分节点 sectorAng 可能缺省或集中，按层序号做温和全圆周均衡，避免俯视扎堆一角
      const baseDomainAng = domAngles[i % domAngles.length];
      const sectorAng = Number.isFinite(rawAng) && rawAng > 0.001
        ? (rawAng + (h1 - 0.5) * 0.45)
        : (baseDomainAng + (h1 - 0.5) * 0.55);
      // 找到最近的素问主枝角，用于俯视时自然形成柔和七枝星簇
      let nearestDom = domAngles[0], bestDist = 999;
      for (const da of domAngles) {
        let diff = Math.abs(Math.atan2(Math.sin(sectorAng - da), Math.cos(sectorAng - da)));
        if (diff < bestDist) { bestDist = diff; nearestDom = da; }
      }

      let px = 0, py = 0, pz = 0;
      let sz = 1.0;
      let col = C_BLUE;
      let major = 0;

      // 0. 检查 li === 0：把所有底层节点强制沿 7 枝主干与圆周均衡排布
      if (id === 'W') {
        coreIdx = i;
        px = 0; py = 0; pz = 0;
        sz = 3.2; col = C_WHITE_GOLD; major = 1;
      } else if (li === 0) {
        // 层 0 situ：宽阔薄荷青绿底座大星盘 + 均衡七枝素问树簇（俯视必成 1:1 完整七枝正圆星树）
        const r = 0.19 + 0.85 * Math.pow(h2, 0.42);
        const branchIdx = k % domAngles.length;
        const branchAng = domAngles[branchIdx];
        const mode = k % 10;
        let ang;
        if (mode < 5) {
          // 50% 沿七大素问主枝分布，保证 7 枝均衡饱满
          ang = branchAng + (h1 - 0.5) * 0.22;
        } else if (mode < 8) {
          // 30% 沿扇区自然分杈展开
          ang = branchAng + (h1 - 0.5) * 0.72;
        } else {
          // 20% 全圆周均衡星尘托底
          ang = (k / tot) * TAU + (h1 - 0.5) * 0.28;
        }
        const diskThick = (1.0 - (r / 1.05) * 0.55) * 0.075;
        py = -0.82 + (h3 - 0.5) * diskThick;
        px = Math.cos(ang) * r;
        pz = Math.sin(ang) * r;
        sz = 0.92 + Math.min(1.45, Math.sqrt(uses + 1) * 0.24) + (h1 > 0.90 ? 0.95 : 0);
        col = h2 > 0.78 ? C_MINT : (h2 > 0.18 ? C_TEAL : C_CYAN);
        if (ti === 1) { sz *= 1.15; major = 1; }
      } else if (li === 1) {
        // 层 1 down：中下层蔚蓝悬浮星盘 + 优雅收拢至腰部的下锥（全圆周均衡）
        const balancedAng = (k / tot) * TAU + (h3 - 0.5) * 0.55;
        if (h2 < 0.76) {
          const r = 0.16 + 0.58 * Math.pow(h1, 0.48);
          py = -0.43 + (h2 - 0.38) * 0.11;
          px = Math.cos(balancedAng) * r;
          pz = Math.sin(balancedAng) * r;
          col = h1 > 0.62 ? C_CYAN : C_BLUE;
        } else {
          const u = h1;
          const r = 0.06 + 0.42 * Math.pow(u, 1.24);
          const ang = k * 2.39996;
          py = -0.09 - u * 0.66;
          px = Math.cos(ang) * r;
          pz = Math.sin(ang) * r;
          col = u < 0.30 ? mixRgb(C_AMBER, C_CYAN, u / 0.30) : C_CYAN;
        }
        sz = 0.78 + Math.min(1.18, Math.sqrt(uses + 1) * 0.20) + (h3 > 0.94 ? 0.78 : 0);
      } else if (li === 2) {
        // 层 2 world：内环星光前提圈
        const ang = (k / tot) * TAU + 0.12;
        const r = 0.24 + 0.15 * h1;
        py = -0.11 + (h2 - 0.5) * 0.07;
        px = Math.cos(ang) * r;
        pz = Math.sin(ang) * r;
        sz = 1.28 + Math.min(0.95, uses * 0.14);
        col = h1 > 0.46 ? C_CYAN : C_AMBER;
        major = 1;
      } else if (li === 3) {
        // 层 3 centre：暖香槟金收腰星核集群
        const ang = k * 2.39996;
        const r = 0.025 + 0.20 * Math.pow(h1, 0.78);
        py = (h2 - 0.5) * 0.12;
        px = Math.cos(ang) * r;
        pz = Math.sin(ang) * r;
        sz = 1.18 + Math.min(1.25, Math.sqrt(uses + 1) * 0.26);
        col = h2 > 0.42 ? C_WHITE_GOLD : C_AMBER;
        major = 1;
      } else if (li === 4) {
        // 层 4 root：中心霜白与暖金纵轴脊柱
        const frac = k / tot;
        const ang = k * 2.39996;
        const r = 0.02 + 0.20 * Math.pow(h1, 0.85);
        py = -0.22 + frac * 0.82;
        px = Math.cos(ang) * r;
        pz = Math.sin(ang) * r;
        sz = 1.02 + Math.min(1.2, Math.sqrt(uses + 1) * 0.22);
        col = Math.abs(py) < 0.22 ? C_WHITE_GOLD : (h2 > 0.52 ? C_FROST : C_AMBER);
        major = 1;
      } else {
        // 层 5 up：双曲张开上漏斗 + 顶部湛蓝星冠盘（全圆周均衡饱满）
        const balancedAng = (k / tot) * TAU + (h3 - 0.5) * 0.52;
        if (h2 > 0.58) {
          const r = 0.24 + 0.62 * Math.pow(h1, 0.42);
          py = 0.80 + (h2 - 0.79) * 0.16;
          px = Math.cos(balancedAng) * r;
          pz = Math.sin(balancedAng) * r;
          col = h1 > 0.72 ? C_CYAN : (h3 > 0.42 ? C_BLUE : C_SAPPHIRE);
        } else {
          const u = Math.pow(h1, 0.90);
          const r = 0.08 + 0.70 * Math.pow(u, 1.38);
          const ang = k * 2.39996 + (h3 - 0.5) * 0.35;
          py = 0.08 + u * 0.73;
          px = Math.cos(ang) * r;
          pz = Math.sin(ang) * r;
          col = py < 0.28 ? mixRgb(C_AMBER, C_BLUE, (py - 0.08) / 0.20) : (h2 > 0.34 ? C_BLUE : C_CYAN);
        }
        sz = 0.78 + Math.min(1.18, Math.sqrt(uses + 1) * 0.21) + (h3 > 0.94 ? 0.82 : 0);
      }

      xyz[i * 3] = px;
      xyz[i * 3 + 1] = py;
      xyz[i * 3 + 2] = pz;
      colors[i * 3] = col[0];
      colors[i * 3 + 1] = col[1];
      colors[i * 3 + 2] = col[2];
      baseSize[i] = sz;
      isMajor[i] = major;
    }

    return { xyz, colors, baseSize, layerArr, isMajor, idToIdx, layersBucket, coreIdx };
  }

  window.createKnowledgeGraphEngine = function (canvas, data, options = {}) {
    const meta = data?.meta || {};
    const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
    const claims = data?.claims || {};
    const layersMeta = Array.isArray(meta.layers) ? meta.layers : [];
    const typesMeta = Array.isArray(meta.types) ? meta.types : [];
    const domainsMeta = Array.isArray(meta.domains) && meta.domains.length ? meta.domains : [
      { id: 'self', title: '与自己', angle: 0.18 },
      { id: 'relatives', title: '与亲族', angle: 1.0776 },
      { id: 'friends', title: '与友人', angle: 1.9752 },
      { id: 'collaborators', title: '与合作者', angle: 2.8728 },
      { id: 'society', title: '与社会', angle: 3.7704 },
      { id: 'nature', title: '与自然', angle: 4.668 },
      { id: 'others', title: '与其它', angle: 5.5656 }
    ];

    const N = nodes.length;
    const geom = buildStarGeometry(nodes, domainsMeta);
    const { xyz, colors, baseSize, layerArr, isMajor, idToIdx, layersBucket, coreIdx } = geom;
    const bgStars = buildBgStars(140);
    const sculptLines = buildSculptureLines();
    const treeLines = buildSuwenTreeLines(domainsMeta);

    // 构建全量 16,637 条有向关系边与双向 CSR 邻接表
    const packedLinks = Array.isArray(data?.links) ? data.links : [];
    const linkTriples = [];
    if (packedLinks.length) {
      for (let i = 0; i + 2 < packedLinks.length; i += 3) {
        linkTriples.push([packedLinks[i] | 0, packedLinks[i + 1] | 0, packedLinks[i + 2] | 0]);
      }
    } else if (Array.isArray(data?.ambientLinks)) {
      for (const e of data.ambientLinks) {
        if (Array.isArray(e) && e.length >= 2) linkTriples.push([e[0] | 0, e[1] | 0, e[2] | 0]);
      }
    }

    const edgeA = new Int32Array(linkTriples.length);
    const edgeB = new Int32Array(linkTriples.length);
    const edgeF = new Uint8Array(linkTriples.length);
    const deg = new Uint32Array(N);
    let validEdges = 0;
    for (let i = 0; i < linkTriples.length; i++) {
      const [a, b, f] = linkTriples[i];
      if (a < 0 || b < 0 || a >= N || b >= N || a === b) continue;
      edgeA[validEdges] = a;
      edgeB[validEdges] = b;
      edgeF[validEdges] = f;
      deg[a]++;
      deg[b]++;
      validEdges++;
    }
    const rowPtr = new Uint32Array(N + 1);
    for (let i = 0; i < N; i++) rowPtr[i + 1] = rowPtr[i] + deg[i];
    const colIdx = new Uint32Array(rowPtr[N]);
    const cursor = rowPtr.slice(0, N);
    for (let i = 0; i < validEdges; i++) {
      const a = edgeA[i], b = edgeB[i];
      colIdx[cursor[a]++] = b;
      colIdx[cursor[b]++] = a;
    }

    // 单位四元数相机（初始优雅微倾，还原参考图标志性斜姿；全程 360° 无锁自由轨迹球）
    const PRESET_3D = qFromYawPitchRoll(-0.42, 0.30, 0.20);
    const PRESET_TOP = qFromYawPitchRoll(0.0, Math.PI * 0.5, 0.0);
    let q = PRESET_3D.slice();
    let qTarget = PRESET_3D.slice();
    let slerpActive = false;
    let velX = 0, velY = 0;
    let zoom = 1.0, targetZoom = 1.0;
    let panX = 0, panY = 0, targetPanX = 0, targetPanY = 0;
    // mat9 = 行优先（JS / Blood WASM 使用）；mat9Col = 列优先（WebGL2 uniformMatrix3fv 使用，严禁传反）
    const mat9 = new Float32Array(9);
    const mat9Col = new Float32Array(9);
    function syncMatrices() {
      qToMat3(q, mat9);
      mat9Col[0] = mat9[0]; mat9Col[1] = mat9[3]; mat9Col[2] = mat9[6];
      mat9Col[3] = mat9[1]; mat9Col[4] = mat9[4]; mat9Col[5] = mat9[7];
      mat9Col[6] = mat9[2]; mat9Col[7] = mat9[5]; mat9Col[8] = mat9[8];
    }
    syncMatrices();

    let width = 960, height = 700, dpr = 1;
    let viewR = 260, viewCx = 480, viewCy = 350;
    let safeTop = 64, safeBottom = 96;
    let activePreset = '3d';

    const state = {
      dimAmbient: 1.0,
      coreEnergy: 1.0,
      highlightMask: new Float32Array(N),
      highlightNodeIds: [],
      highlightSet: new Set(),
      activeDomain: null,
      pulseProgress: 0,
      lowDetail: false
    };
    let activeEdgePairs = [];
    let bloomAge = -1;
    const BLOOM_DUR = 1.45;
    let projDirty = true;
    let screenBuf = new Float32Array(N * 4);
    let nodeUploadBuf = new Float32Array(N * 10);
    let hoveredIdx = -1;
    let wasm = null, wasmReady = false;
    let disposed = false;
    let contextLost = false;

    // 同步 2D 光效叠加层（收腰香槟金光晕与横贯细芒 + 高亮因果弧线 + 俯视七枝素问标签）
    let overlayCanvas = null;
    let octx = null;
    if (typeof document !== 'undefined' && canvas && canvas.parentElement && typeof canvas.parentElement.appendChild === 'function') {
      overlayCanvas = document.createElement('canvas');
      overlayCanvas.className = 'graph-overlay-canvas';
      overlayCanvas.setAttribute('aria-hidden', 'true');
      overlayCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;';
      canvas.parentElement.appendChild(overlayCanvas);
      octx = overlayCanvas.getContext('2d');
    }

    // WebGL2 初始化
    let gl = null, ctx2d = null, renderer = 'canvas2d';
    let nodeProg, lineProg, nodeVbo, edgeVbo, ribVbo, ringVbo, treeVbo;
    let locNode = {}, locLine = {};

    function compileShader(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
      return s;
    }
    function makeProg(vs, fs) {
      const a = compileShader(gl.VERTEX_SHADER, vs);
      const b = compileShader(gl.FRAGMENT_SHADER, fs);
      if (!a || !b) return null;
      const p = gl.createProgram();
      gl.attachShader(p, a); gl.attachShader(p, b); gl.linkProgram(p);
      gl.deleteShader(a); gl.deleteShader(b);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { gl.deleteProgram(p); return null; }
      return p;
    }

    function initGL() {
      if (!canvas || typeof canvas.getContext !== 'function') return false;
      try {
        gl = canvas.getContext('webgl2', {
          alpha: true, antialias: true,
          powerPreference: 'high-performance',
          premultipliedAlpha: false
        });
      } catch { gl = null; }
      if (!gl) return false;

      const lineVS = `#version 300 es
        in vec3 aPos;
        in vec4 aColor;
        uniform mat3 uMat;
        uniform vec2 uCenter;
        uniform vec2 uView;
        uniform float uScale;
        uniform float uAlphaScale;
        out vec4 vColor;
        void main() {
          vec3 rp = uMat * aPos;
          float ps = 1.0 / max(0.45, 1.0 - rp.z * 0.14);
          float sx = uCenter.x + rp.x * uScale * ps;
          float sy = uCenter.y - rp.y * uScale * ps;
          gl_Position = vec4((sx / uView.x) * 2.0 - 1.0, 1.0 - (sy / uView.y) * 2.0, clamp(-rp.z * 0.4, -0.99, 0.99), 1.0);
          vColor = vec4(aColor.rgb, clamp(aColor.a * uAlphaScale, 0.0, 1.0));
        }`;
      const lineFS = `#version 300 es
        precision mediump float;
        in vec4 vColor;
        out vec4 outColor;
        void main() { outColor = vColor; }`;

      const nodeVS = `#version 300 es
        in vec3 aPos;
        in vec3 aColor;
        in float aSize;
        in float aHi;
        in float aMajor;
        in float aLayer;
        uniform mat3 uMat;
        uniform vec2 uCenter;
        uniform vec2 uView;
        uniform float uScale;
        uniform float uDpr;
        uniform float uSizeMul;
        uniform float uDim;
        uniform float uTop;
        uniform float uBloom;
        out vec3 vColor;
        out float vAlpha;
        out float vHi;
        void main() {
          vec3 rp = uMat * aPos;
          float ps = 1.0 / max(0.45, 1.0 - rp.z * 0.14);
          float sx = uCenter.x + rp.x * uScale * ps;
          float sy = uCenter.y - rp.y * uScale * ps;
          gl_Position = vec4((sx / uView.x) * 2.0 - 1.0, 1.0 - (sy / uView.y) * 2.0, clamp(-rp.z * 0.4, -0.99, 0.99), 1.0);

          float depthTone = mix(clamp(0.64 + 0.36 * rp.z, 0.34, 1.06), 0.96, uTop);
          float rad = length(aPos.xz);
          float wave = 0.0;
          if (uBloom >= 0.0) {
            float wR = uBloom * 1.42;
            wave = exp(-pow((rad - wR) * 4.4, 2.0)) * (1.0 - smoothstep(0.64, 1.0, uBloom));
          }
          // 俯视时柔和退隐上下锥体，突出七枝薄荷青素问树图
          float layerFade = (aLayer > 0.5 && aLayer < 2.5) ? (1.0 - 0.54 * uTop) : (aLayer > 4.5 ? (1.0 - 0.58 * uTop) : 1.0);

          float px = aSize * uSizeMul * (0.95 + 0.18 * ps) * (1.0 + aHi * 0.90 + wave * 0.50);
          gl_PointSize = clamp(px * uDpr * 4.2, 2.2 * uDpr, 22.0 * uDpr);

          vec3 gold = vec3(1.0, 0.88, 0.56);
          vColor = mix(aColor, gold, clamp(aHi * 0.55 + wave * 0.55, 0.0, 0.92));
          float baseA = (aMajor > 0.5 ? 0.96 : 0.88) * depthTone * uDim * layerFade;
          vAlpha = clamp(max(baseA, aHi * 0.99) + wave * 0.35, 0.14, 1.0);
          vHi = clamp(aHi + wave * 0.45, 0.0, 1.0);
        }`;

      const nodeFS = `#version 300 es
        precision mediump float;
        in vec3 vColor;
        in float vAlpha;
        in float vHi;
        out vec4 outColor;
        void main() {
          vec2 p = (gl_PointCoord - 0.5) * 2.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          // 明亮晶莹的星辰光核 + 柔美彩色光晕（缩小依然清晰闪烁，绝不发暗或糊白）
          float core = exp(-r2 * 6.5);
          float halo = exp(-r2 * 2.1) * (0.42 + vHi * 0.28);
          vec3 col = mix(vColor, vec3(1.0, 0.98, 0.93), core * 0.56);
          float a = clamp((core * 0.98 + halo) * vAlpha, 0.0, 1.0);
          outColor = vec4(col, a);
        }`;

      lineProg = makeProg(lineVS, lineFS);
      nodeProg = makeProg(nodeVS, nodeFS);
      if (!lineProg || !nodeProg) { gl = null; return false; }

      for (const n of ['aPos', 'aColor']) locLine[n] = gl.getAttribLocation(lineProg, n);
      for (const n of ['uMat', 'uCenter', 'uView', 'uScale', 'uAlphaScale']) locLine[n] = gl.getUniformLocation(lineProg, n);
      for (const n of ['aPos', 'aColor', 'aSize', 'aHi', 'aMajor', 'aLayer']) locNode[n] = gl.getAttribLocation(nodeProg, n);
      for (const n of ['uMat', 'uCenter', 'uView', 'uScale', 'uDpr', 'uSizeMul', 'uDim', 'uTop', 'uBloom']) locNode[n] = gl.getUniformLocation(nodeProg, n);

      nodeVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, nodeVbo);
      gl.bufferData(gl.ARRAY_BUFFER, N * 10 * 4, gl.DYNAMIC_DRAW);
      uploadNodes();

      // 全部 16,637 条真实有向关系边（细腻丝光，正常 Alpha 叠加不爆白）
      const edgeVerts = new Float32Array(validEdges * 14);
      for (let i = 0; i < validEdges; i++) {
        const a = edgeA[i], b = edgeB[i], f = edgeF[i];
        const rgb = (f & 6) ? C_AMBER : (layerArr[a] === 0 || layerArr[b] === 0 ? C_TEAL : C_BLUE);
        const alpha = (f & 4) ? 0.11 : (f & 2) ? 0.072 : (f & 1) ? 0.048 : 0.032;
        const o = i * 14;
        edgeVerts[o] = xyz[a * 3]; edgeVerts[o + 1] = xyz[a * 3 + 1]; edgeVerts[o + 2] = xyz[a * 3 + 2];
        edgeVerts[o + 3] = rgb[0]; edgeVerts[o + 4] = rgb[1]; edgeVerts[o + 5] = rgb[2]; edgeVerts[o + 6] = alpha;
        edgeVerts[o + 7] = xyz[b * 3]; edgeVerts[o + 8] = xyz[b * 3 + 1]; edgeVerts[o + 9] = xyz[b * 3 + 2];
        edgeVerts[o + 10] = rgb[0]; edgeVerts[o + 11] = rgb[1]; edgeVerts[o + 12] = rgb[2]; edgeVerts[o + 13] = alpha;
      }
      edgeVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, edgeVbo);
      gl.bufferData(gl.ARRAY_BUFFER, edgeVerts, gl.STATIC_DRAW);

      ribVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ribVbo);
      gl.bufferData(gl.ARRAY_BUFFER, sculptLines.ribData, gl.STATIC_DRAW);

      ringVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, ringVbo);
      gl.bufferData(gl.ARRAY_BUFFER, sculptLines.ringData, gl.STATIC_DRAW);

      treeVbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, treeVbo);
      gl.bufferData(gl.ARRAY_BUFFER, treeLines, gl.STATIC_DRAW);

      renderer = 'webgl2';
      return true;
    }

    function uploadNodes() {
      if (disposed || contextLost || !gl || !nodeVbo) return;
      for (let i = 0; i < N; i++) {
        const b = i * 10;
        nodeUploadBuf[b] = xyz[i * 3]; nodeUploadBuf[b + 1] = xyz[i * 3 + 1]; nodeUploadBuf[b + 2] = xyz[i * 3 + 2];
        nodeUploadBuf[b + 3] = colors[i * 3]; nodeUploadBuf[b + 4] = colors[i * 3 + 1]; nodeUploadBuf[b + 5] = colors[i * 3 + 2];
        nodeUploadBuf[b + 6] = baseSize[i];
        nodeUploadBuf[b + 7] = state.highlightMask[i];
        nodeUploadBuf[b + 8] = isMajor[i];
        nodeUploadBuf[b + 9] = layerArr[i];
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, nodeVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, nodeUploadBuf);
    }

    const onContextLost = e => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      if (disposed) return;
      contextLost = false;
      let ok = false;
      try {
        ok = initGL() && Boolean(gl) && !gl.isContextLost?.();
      } catch {
        ok = false;
      }
      if (ok) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        projDirty = true;
        if (typeof options.onContextRestored === 'function') options.onContextRestored();
      } else {
        gl = null;
        try { ctx2d = canvas?.getContext?.('2d') || null; } catch { ctx2d = null; }
        renderer = 'canvas2d';
        projDirty = true;
      }
    };
    if (canvas && typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', onContextLost);
      canvas.addEventListener('webglcontextrestored', onContextRestored);
    }

    if (!initGL()) {
      try { ctx2d = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null; } catch { ctx2d = null; }
      renderer = 'canvas2d';
    }

    function updateMetrics() {
      const topFactor = smoothstep(0.66, 0.94, Math.abs(mat9[7]));
      const compact = width < 640 || height < 460;
      const isMobileSplit = width <= 720 && height < 520;
      safeTop = isMobileSplit ? 54 : (compact ? 64 : 74);
      safeBottom = options.getBottomInset
        ? options.getBottomInset()
        : (isMobileSplit ? 64 : (compact ? 164 : 196));
      const availH = Math.max(120, height - safeTop - safeBottom);
      const availW = Math.max(140, width - (compact ? 24 : 52));
      // 刚体等比例尺度：桌面 3D 留足底盘呼吸带，俯视树图饱满舒展，手机分屏最大化并居中
      const hRatio = isMobileSplit ? 0.455 : lerp(0.415, 0.445, topFactor);
      const wRatio = isMobileSplit ? 0.44 : 0.42;
      viewR = Math.min(availW * wRatio, availH * hRatio);
      const yLift = isMobileSplit ? 0 : (1 - topFactor) * -10;
      viewCx = width * 0.5 + panX;
      viewCy = safeTop + availH * 0.5 + yLift + panY;
    }

    function resize(w, h, nextDpr = 1) {
      if (disposed) return;
      w = Math.max(1, Math.round(w || width));
      h = Math.max(1, Math.round(h || height));
      const cap = renderer === 'webgl2' ? (options.pixelRatioCap || 2) : 1.5;
      const ratio = Math.min(Math.max(1, nextDpr || 1), cap);
      width = w;
      height = h;
      dpr = ratio;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      if (gl && !contextLost) gl.viewport(0, 0, canvas.width, canvas.height);
      if (ctx2d) ctx2d.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
      if (overlayCanvas && octx) {
        overlayCanvas.width = Math.max(1, Math.round(w * dpr));
        overlayCanvas.height = Math.max(1, Math.round(h * dpr));
        octx.setTransform(overlayCanvas.width / w, 0, 0, overlayCanvas.height / h, 0, 0);
      }
      updateMetrics();
      projDirty = true;
    }

    function projectPoint(wx, wy, wz) {
      const rx = mat9[0] * wx + mat9[1] * wy + mat9[2] * wz;
      const ry = mat9[3] * wx + mat9[4] * wy + mat9[5] * wz;
      const rz = mat9[6] * wx + mat9[7] * wy + mat9[8] * wz;
      const ps = 1 / Math.max(0.45, 1 - rz * 0.14);
      const scale = viewR * zoom * ps;
      return { x: viewCx + rx * scale, y: viewCy - ry * scale, z: rz, ps };
    }

    function projectAll(mouseX = -9999, mouseY = -9999, hitR = 0) {
      updateMetrics();
      const scale = viewR * zoom;
      if (wasm && wasmReady && typeof wasm.project === 'function') {
        const res = wasm.project(xyz, N, mat9, viewCx, viewCy, scale, mouseX, mouseY, hitR);
        screenBuf = res.screen;
        projDirty = false;
        return { hit: res.hit };
      }
      const r2 = hitR * hitR;
      let best = -1, bestD2 = r2 + 1, bestZ = -1e6;
      for (let i = 0; i < N; i++) {
        const b = i * 3;
        const gx = xyz[b], gy = xyz[b + 1], gz = xyz[b + 2];
        const rx = mat9[0] * gx + mat9[1] * gy + mat9[2] * gz;
        const ry = mat9[3] * gx + mat9[4] * gy + mat9[5] * gz;
        const rz = mat9[6] * gx + mat9[7] * gy + mat9[8] * gz;
        const ps = 1 / Math.max(0.45, 1 - rz * 0.14);
        const sx = viewCx + rx * scale * ps;
        const sy = viewCy - ry * scale * ps;
        const o = i * 4;
        screenBuf[o] = sx; screenBuf[o + 1] = sy; screenBuf[o + 2] = rz; screenBuf[o + 3] = ps;
        if (hitR > 0) {
          const dx = sx - mouseX, dy = sy - mouseY, d2 = dx * dx + dy * dy;
          if (d2 <= r2 && (d2 < bestD2 - 1 || (Math.abs(d2 - bestD2) <= 1 && rz > bestZ))) {
            best = i; bestD2 = d2; bestZ = rz;
          }
        }
      }
      projDirty = false;
      return { hit: best };
    }

    // ===== 真正屏幕空间 360°×360° 无锁自由轨迹球旋转 =====
    function rotateBy(dx, dy) {
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) return;
      // 单轴屏幕空间四元数旋转（左乘）：
      // 右拖 dx>0 -> 绕 +Y 正转 (前面点向右)；下拖 dy>0 -> 绕 +X 正转 (前面点向下)
      const angle = len * 0.0075;
      const qDelta = qAxisAngle(dy / len, dx / len, 0, angle);
      q = qNorm(qMul(qDelta, q));
      qTarget = q.slice();
      slerpActive = false;
      syncMatrices();
      activePreset = 'custom';
      projDirty = true;
    }

    // 绕星图自身对称轴优雅自转（倾角保持不变，不晃动）
    function spinLocalY(rad) {
      if (!Number.isFinite(rad) || Math.abs(rad) < 1e-7) return;
      q = qNorm(qMul(q, qAxisAngle(0, 1, 0, rad)));
      qTarget = q.slice();
      syncMatrices();
      projDirty = true;
    }

    function panBy(dx, dy) {
      const lim = Math.max(180, viewR * zoom * 0.9);
      targetPanX = clamp(targetPanX + dx, -lim, lim);
      targetPanY = clamp(targetPanY + dy, -lim, lim);
      panX = targetPanX; panY = targetPanY;
      projDirty = true;
    }

    function zoomAt(factor, clientX, clientY) {
      const oldZ = targetZoom;
      const nextZ = clamp(oldZ * factor, 0.42, 4.2);
      if (Number.isFinite(clientX) && Number.isFinite(clientY) && canvas?.getBoundingClientRect) {
        const rect = canvas.getBoundingClientRect();
        const lx = (clientX - rect.left) * (width / Math.max(1, rect.width));
        const ly = (clientY - rect.top) * (height / Math.max(1, rect.height));
        const r = nextZ / Math.max(0.001, oldZ);
        const baseCx = width * 0.5;
        const baseCy = viewCy - panY;
        targetPanX = (lx - baseCx) - (lx - baseCx - targetPanX) * r;
        targetPanY = (ly - baseCy) - (ly - baseCy - targetPanY) * r;
        const lim = Math.max(180, viewR * nextZ * 0.9);
        targetPanX = clamp(targetPanX, -lim, lim);
        targetPanY = clamp(targetPanY, -lim, lim);
      }
      targetZoom = nextZ;
      projDirty = true;
    }

    function setViewPreset(name) {
      velX = velY = 0;
      if (name === 'top') {
        qTarget = PRESET_TOP.slice();
        activePreset = 'top';
      } else {
        qTarget = PRESET_3D.slice();
        activePreset = '3d';
      }
      slerpActive = true;
      targetZoom = 1.0;
      targetPanX = 0;
      targetPanY = 0;
      projDirty = true;
    }

    function setCamera(cam = {}) {
      if (cam.yaw !== undefined || cam.pitch !== undefined || cam.roll !== undefined) {
        q = qFromYawPitchRoll(cam.yaw ?? -0.42, cam.pitch ?? 0.30, cam.roll ?? 0.20);
        qTarget = q.slice(); slerpActive = false; velX = velY = 0;
        syncMatrices();
      }
      if (cam.zoom !== undefined) { zoom = targetZoom = clamp(Number(cam.zoom) || 1, 0.42, 4.2); }
      if (cam.offsetX !== undefined) { panX = targetPanX = Number(cam.offsetX) || 0; }
      if (cam.offsetY !== undefined) { panY = targetPanY = Number(cam.offsetY) || 0; }
      projDirty = true;
    }

    function setCameraTarget(cam = {}) {
      if (cam.yaw !== undefined || cam.pitch !== undefined) {
        qTarget = qFromYawPitchRoll(cam.yaw ?? -0.42, cam.pitch ?? 0.30, cam.roll ?? 0.20);
        slerpActive = true;
      }
      if (cam.zoom !== undefined) targetZoom = clamp(Number(cam.zoom) || 1, 0.42, 4.2);
      if (cam.offsetX !== undefined) targetPanX = Number(cam.offsetX) || 0;
      if (cam.offsetY !== undefined) targetPanY = Number(cam.offsetY) || 0;
    }

    function impulse(vx, vy) {
      velX = clamp(Number(vx) || 0, -4.5, 4.5);
      velY = clamp(Number(vy) || 0, -4.5, 4.5);
    }

    function matchDomain(title) {
      if (!title) return null;
      const needle = String(title).trim();
      return domainsMeta.find(d => d.title === needle || d.id === needle)
        || domainsMeta.find(d => needle.includes(d.title) || d.title.includes(needle))
        || null;
    }

    function focusDomain(domainTitle) {
      const hit = matchDomain(domainTitle);
      if (!hit) return;
      state.activeDomain = hit.title;
      qTarget = qFromYawPitchRoll(hit.angle - Math.PI * 0.5, 0.30, -0.18);
      slerpActive = true;
    }

    function triggerBloom(domainTitle) {
      if (domainTitle) focusDomain(domainTitle);
      bloomAge = 0;
      state.coreEnergy = 1.38;
    }

    function jsBfs(seeds, maxDepth, maxVisited) {
      const dist = new Int32Array(N); dist.fill(-1);
      const parent = new Int32Array(N); parent.fill(-1);
      const queue = [];
      let head = 0;
      for (const s of seeds) {
        if (s >= 0 && s < N && dist[s] === -1) { dist[s] = 0; queue.push(s); }
      }
      while (head < queue.length && queue.length < maxVisited) {
        const u = queue[head++];
        if (dist[u] >= maxDepth) continue;
        for (let e = rowPtr[u]; e < rowPtr[u + 1]; e++) {
          const v = colIdx[e];
          if (dist[v] === -1) {
            dist[v] = dist[u] + 1;
            parent[v] = u;
            queue.push(v);
            if (queue.length >= maxVisited) break;
          }
        }
      }
      return { dist, parent, visited: queue.length };
    }

    function traceFromNodes(seedIds = [], maxDepth = 3) {
      const seeds = [];
      for (const id of (Array.isArray(seedIds) ? seedIds : [])) {
        const idx = idToIdx.get(String(id));
        if (idx !== undefined && idx >= 0 && idx < N) seeds.push(idx);
      }
      if (!seeds.length) seeds.push(coreIdx);
      const depth = clamp(Number(maxDepth) || 3, 1, 5);
      const usedWasm = Boolean(wasm && wasmReady && typeof wasm.trace === 'function');
      const res = usedWasm
        ? wasm.trace(rowPtr, colIdx, N, Uint32Array.from(seeds), depth, MAX_TRACE)
        : jsBfs(seeds, depth, MAX_TRACE);

      state.highlightMask.fill(0);
      state.highlightSet.clear();
      const outIds = [];
      const pairs = [];
      const pairIdx = [];
      const byLayer = {};
      for (let i = 0; i < N; i++) {
        if (res.dist[i] < 0) continue;
        state.highlightMask[i] = 1;
        state.highlightSet.add(i);
        outIds.push(nodes[i][0]);
        const lk = LAYER_KEYS[layerArr[i]];
        byLayer[lk] = (byLayer[lk] || 0) + 1;
        const p = res.parent[i];
        if (p >= 0) { pairs.push([nodes[p][0], nodes[i][0]]); pairIdx.push([p, i]); }
      }
      state.highlightNodeIds = outIds;
      state.dimAmbient = 0.44;
      activeEdgePairs = pairIdx;
      uploadNodes();
      triggerBloom();
      return { nodeIds: outIds, edgePairs: pairs, byLayer, usedWasm };
    }

    function setState(next = {}) {
      if (next.dimAmbient !== undefined) state.dimAmbient = clamp(Number(next.dimAmbient), 0.20, 1.0);
      if (next.coreEnergy !== undefined) state.coreEnergy = clamp(Number(next.coreEnergy), 0.5, 1.8);
      if (next.lowDetail !== undefined) state.lowDetail = Boolean(next.lowDetail);
      if (next.activeDomain !== undefined) state.activeDomain = next.activeDomain;
      if (next.highlightNodeIds !== undefined || next.highlightEdges !== undefined) {
        state.highlightMask.fill(0);
        state.highlightSet.clear();
        const idsIn = next.highlightNodeIds ?? state.highlightNodeIds;
        state.highlightNodeIds = Array.isArray(idsIn) ? idsIn : [];
        for (const id of state.highlightNodeIds) {
          const idx = idToIdx.get(String(id));
          if (idx !== undefined) { state.highlightMask[idx] = 1; state.highlightSet.add(idx); }
        }
        const pairIdx = [];
        for (const pair of (next.highlightEdges || [])) {
          const a = idToIdx.get(String(pair[0]));
          const b = idToIdx.get(String(pair[1]));
          if (a !== undefined && b !== undefined) {
            pairIdx.push([a, b]);
            state.highlightMask[a] = 1; state.highlightMask[b] = 1;
            state.highlightSet.add(a); state.highlightSet.add(b);
          }
        }
        activeEdgePairs = pairIdx;
        uploadNodes();
      }
      return state;
    }

    function stepCamera(dt) {
      dt = clamp(Number(dt) || 0, 0, 0.08);
      let moved = false;

      const vLen = Math.hypot(velX, velY);
      if (vLen > 0.001) {
        const qDelta = qAxisAngle(velY / vLen, velX / vLen, 0, vLen * dt);
        q = qNorm(qMul(qDelta, q));
        qTarget = q.slice();
        const drag = Math.exp(-dt * 4.6);
        velX *= drag; velY *= drag;
        moved = true;
      } else {
        velX = velY = 0;
      }

      if (slerpActive) {
        const k = 1 - Math.exp(-dt * 7.2);
        q = qSlerp(q, qTarget, k);
        if (qDot(q, qTarget) > 0.9999) { q = qTarget.slice(); slerpActive = false; }
        moved = true;
      }

      const zk = 1 - Math.exp(-dt * 9.0);
      if (Math.abs(targetZoom - zoom) > 0.0005) { zoom += (targetZoom - zoom) * zk; moved = true; }
      else zoom = targetZoom;
      if (Math.abs(targetPanX - panX) > 0.1 || Math.abs(targetPanY - panY) > 0.1) {
        panX += (targetPanX - panX) * zk;
        panY += (targetPanY - panY) * zk;
        moved = true;
      } else { panX = targetPanX; panY = targetPanY; }

      if (bloomAge >= 0) {
        bloomAge += dt;
        if (bloomAge >= BLOOM_DUR) { bloomAge = -1; state.coreEnergy = 1.0; }
        moved = true;
      }

      if (moved) {
        syncMatrices();
        activePreset = Math.abs(mat9[4]) < 0.25 && Math.abs(mat9[7]) > 0.9 ? 'top' : (qDot(q, PRESET_3D) > 0.99 ? '3d' : 'custom');
        projDirty = true;
      }
      return moved;
    }

    function drawOverlay(timeSec) {
      if (!octx) return;
      octx.clearRect(0, 0, width, height);

      // 俯视显影系数：正俯视(树图)时平滑浮现七枝素问树标签与光脉
      const topFactor = smoothstep(0.66, 0.94, Math.abs(mat9[7]));

      // 1. 远景微光星尘（增加深空通透层次，极克制不抢主角）
      for (let i = 0; i < bgStars.length; i++) {
        const s = bgStars[i];
        const tw = 0.65 + 0.35 * Math.sin(timeSec * s.sp + s.ph);
        octx.fillStyle = s.cool
          ? `rgba(182, 218, 255, ${(s.a * tw).toFixed(3)})`
          : `rgba(255, 232, 188, ${(s.a * tw).toFixed(3)})`;
        octx.fillRect(s.u * width, s.v * height, s.r, s.r);
      }

    // 2. 标志性香槟金收腰星核光晕 + 横贯倾斜细光芒（温润明亮，对齐参考图）
      const cp = projectPoint(0, 0, 0);
      const glowR = clamp(viewR * 0.34 * Math.sqrt(zoom), 36, 128) * (0.94 + 0.16 * state.coreEnergy);
      const waistOpacity = (1.0 - 0.52 * topFactor) * clamp(state.coreEnergy * 0.72, 0.52, 0.88);
      octx.save();
      octx.globalCompositeOperation = 'lighter';
      const wg = octx.createRadialGradient(cp.x, cp.y, 0, cp.x, cp.y, glowR);
      wg.addColorStop(0.0, `rgba(255, 250, 224, ${(waistOpacity * 0.92).toFixed(3)})`);
      wg.addColorStop(0.16, `rgba(255, 218, 136, ${(waistOpacity * 0.54).toFixed(3)})`);
      wg.addColorStop(0.46, `rgba(222, 166, 74, ${(waistOpacity * 0.18).toFixed(3)})`);
      wg.addColorStop(1.0, 'rgba(218, 160, 72, 0)');
      octx.fillStyle = wg;
      octx.beginPath();
      octx.arc(cp.x, cp.y, glowR, 0, TAU);
      octx.fill();

      // 底部薄荷青柔光与顶部湛蓝星云柔光衬底（让光雕更有参考图的通透空气感）
      if (topFactor < 0.80) {
        const pBot = projectPoint(0, -0.82, 0);
        const rBot = clamp(viewR * 0.86 * Math.sqrt(zoom), 68, 280);
        const bg1 = octx.createRadialGradient(pBot.x, pBot.y, 0, pBot.x, pBot.y, rBot);
        bg1.addColorStop(0, `rgba(54, 240, 214, ${(0.18 * (1 - topFactor)).toFixed(3)})`);
        bg1.addColorStop(0.5, `rgba(28, 178, 172, ${(0.07 * (1 - topFactor)).toFixed(3)})`);
        bg1.addColorStop(1, 'rgba(28, 178, 172, 0)');
        octx.fillStyle = bg1;
        octx.beginPath(); octx.arc(pBot.x, pBot.y, rBot, 0, TAU); octx.fill();

        const pTop = projectPoint(0, 0.58, 0);
        const rTop = clamp(viewR * 0.78 * Math.sqrt(zoom), 60, 250);
        const bg2 = octx.createRadialGradient(pTop.x, pTop.y, 0, pTop.x, pTop.y, rTop);
        bg2.addColorStop(0, `rgba(74, 164, 255, ${(0.20 * (1 - topFactor)).toFixed(3)})`);
        bg2.addColorStop(0.52, `rgba(38, 108, 224, ${(0.08 * (1 - topFactor)).toFixed(3)})`);
        bg2.addColorStop(1, 'rgba(38, 108, 224, 0)');
        octx.fillStyle = bg2;
        octx.beginPath(); octx.arc(pTop.x, pTop.y, rTop, 0, TAU); octx.fill();
      }

      // 随模型 3D 姿态一同倾斜的极细金色横向星芒
      if (topFactor < 0.75) {
        const pL = projectPoint(-0.62, 0, 0);
        const pR = projectPoint(0.62, 0, 0);
        const lg = octx.createLinearGradient(pL.x, pL.y, pR.x, pR.y);
        const sa = (1 - topFactor * 1.2) * 0.38;
        lg.addColorStop(0.0, 'rgba(255, 224, 148, 0)');
        lg.addColorStop(0.32, `rgba(255, 218, 134, ${(sa * 0.45).toFixed(3)})`);
        lg.addColorStop(0.50, `rgba(255, 248, 218, ${sa.toFixed(3)})`);
        lg.addColorStop(0.68, `rgba(255, 218, 134, ${(sa * 0.45).toFixed(3)})`);
        lg.addColorStop(1.0, 'rgba(255, 224, 148, 0)');
        octx.strokeStyle = lg;
        octx.lineWidth = 1.2;
        octx.beginPath();
        octx.moveTo(pL.x, pL.y);
        octx.lineTo(pR.x, pR.y);
        octx.stroke();
      }
      octx.restore();

      // 3. 高亮因果弧线 + 沿线滑动光珠（仅在对话/报告溯源时显现，柔和克制）
      if (activeEdgePairs.length) {
        const t = (timeSec * 0.42) % 1;
        octx.save();
        const maxArcs = Math.min(activeEdgePairs.length, 32);
        for (let i = 0; i < maxArcs; i++) {
          const [a, b] = activeEdgePairs[i];
          const x1 = screenBuf[a * 4], y1 = screenBuf[a * 4 + 1];
          const x2 = screenBuf[b * 4], y2 = screenBuf[b * 4 + 1];
          const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
          if (len < 10) continue;
          const bend = (i % 2 ? 1 : -1) * Math.min(len * 0.14, 28);
          const cx = (x1 + x2) * 0.5 - (dy / len) * bend;
          const cy = (y1 + y2) * 0.5 + (dx / len) * bend;
          octx.beginPath();
          octx.moveTo(x1, y1);
          octx.quadraticCurveTo(cx, cy, x2, y2);
          octx.strokeStyle = 'rgba(255, 222, 146, 0.34)';
          octx.lineWidth = 0.95;
          octx.stroke();

          if (i < 10) {
            const u = (t + i * 0.19) % 1;
            const q0 = 1 - u;
            const bx = q0 * q0 * x1 + 2 * q0 * u * cx + u * u * x2;
            const by = q0 * q0 * y1 + 2 * q0 * u * cy + u * u * y2;
            octx.beginPath();
            octx.arc(bx, by, 2.0, 0, TAU);
            octx.fillStyle = '#fff3cf';
            octx.fill();
          }
        }
        octx.restore();
      }

      // 4. 高亮关键节点极简文字（最多 6 个，外偏避线 + 极淡暗色毛玻璃底，零穿线）
      if (state.highlightSet.size > 0) {
        const boxes = [];
        let shown = 0;
        const drawPill = (ctx, x, y, w, h, r) => {
          ctx.beginPath();
          ctx.moveTo(x + r, y);
          ctx.arcTo(x + w, y, x + w, y + h, r);
          ctx.arcTo(x + w, y + h, x, y + h, r);
          ctx.arcTo(x, y + h, x, y, r);
          ctx.arcTo(x, y, x + w, y, r);
          ctx.closePath();
        };
        octx.save();
        octx.font = '500 11px -apple-system, "PingFang SC", sans-serif';
        octx.textAlign = 'center';
        octx.textBaseline = 'middle';
        for (const idx of state.highlightSet) {
          if (idx === coreIdx || shown >= 6 || !nodes[idx]) continue;
          const sx = screenBuf[idx * 4], sy = screenBuf[idx * 4 + 1];
          const dx = sx - cp.x, dy = sy - cp.y;
          const dlen = Math.hypot(dx, dy) || 1;
          const outX = sx + (dx / dlen) * 14;
          const outY = sy + (dy / dlen) * 10 - (dy > -12 ? 12 : 16);
          const title = String(nodes[idx][8] || nodes[idx][6] || '');
          if (!title || title === '研读节点' || sx < 24 || sx > width - 24 || sy < safeTop || sy > height - 44) continue;
          const shortTitle = title.length > 9 ? title.slice(0, 8) + '…' : title;
          const tw = octx.measureText(shortTitle).width + 14;
          const bh = 20;
          const lx = clamp(outX, tw * 0.5 + 10, width - tw * 0.5 - 10);
          const ly = clamp(outY, safeTop + bh * 0.5 + 4, height - Math.max(58, safeBottom - 6));
          const bx = lx - tw * 0.5, by = ly - bh * 0.5;
          if (boxes.some(b => bx < b.x + b.w + 8 && bx + tw + 8 > b.x && by < b.y + b.h + 6 && by + bh + 6 > b.y)) continue;
          boxes.push({ x: bx, y: by, w: tw, h: bh });
          drawPill(octx, bx, by, tw, bh, 7);
          octx.fillStyle = 'rgba(6, 11, 20, 0.78)';
          octx.fill();
          octx.strokeStyle = 'rgba(255, 224, 152, 0.22)';
          octx.lineWidth = 0.8;
          octx.stroke();
          octx.fillStyle = 'rgba(255, 243, 210, 0.96)';
          octx.fillText(shortTitle, lx, ly + 0.5);
          shown++;
        }
        octx.restore();
      }

      // 5. 俯视彩蛋：七大素问领域极简发光文字（贴齐外环引导线端点外侧，动态对齐防碰环）
      if (topFactor > 0.04) {
        const isSmall = width < 640;
        const fontSz = isSmall ? 11 : 12.5;
        octx.save();
        octx.globalAlpha = topFactor;
        octx.font = `500 ${fontSz}px -apple-system, "PingFang SC", sans-serif`;
        octx.shadowColor = 'rgba(4, 9, 18, 0.95)';
        octx.shadowBlur = 7;
        const anchorR = 0.98;
        const labelR = isSmall ? 1.07 : 1.065;
        for (const d of domainsMeta) {
          const ang = Number(d.angle) || 0;
          const dirX = Math.cos(ang), dirZ = Math.sin(ang);
          const ap = projectPoint(anchorR * dirX, -0.82, anchorR * dirZ);
          const p = projectPoint(labelR * dirX, -0.82, labelR * dirZ);
          // 计算相对于画面中心的径向方向，确保不同旋转角下依然贴齐外侧
          const vx = p.x - ap.x, vy = p.y - ap.y;
          const vlen = Math.hypot(vx, vy) || 1;
          const ux = vx / vlen, uy = vy / vlen;
          const align = ux > 0.34 ? 'left' : (ux < -0.34 ? 'right' : 'center');
          const baseline = uy > 0.55 ? 'top' : (uy < -0.55 ? 'bottom' : 'middle');
          const padX = align === 'center' ? 32 : 12;
          const lx = clamp(p.x + ux * 2, padX, width - padX);
          const ly = clamp(p.y + uy * 2, safeTop + 6, height - Math.max(58, safeBottom - 8));
          // 外环节点微光锚点
          octx.beginPath();
          octx.arc(ap.x, ap.y, isSmall ? 2.1 : 2.6, 0, TAU);
          octx.fillStyle = 'rgba(130, 245, 228, 0.92)';
          octx.fill();
          octx.textAlign = align;
          octx.textBaseline = baseline;
          const labelText = String(d.title || '');
          const ltw = octx.measureText(labelText).width;
          const padH = isSmall ? 5 : 6;
          const bh = isSmall ? 17 : 19;
          const bx = align === 'left' ? lx - padH : (align === 'right' ? lx - ltw - padH : lx - ltw * 0.5 - padH);
          const by = baseline === 'top' ? ly - 2 : (baseline === 'bottom' ? ly - bh + 2 : ly - bh * 0.5);
          const bw = ltw + padH * 2;
          const rad = 6;
          octx.beginPath();
          octx.moveTo(bx + rad, by);
          octx.arcTo(bx + bw, by, bx + bw, by + bh, rad);
          octx.arcTo(bx + bw, by + bh, bx, by + bh, rad);
          octx.arcTo(bx, by + bh, bx, by, rad);
          octx.arcTo(bx, by, bx + bw, by, rad);
          octx.closePath();
          octx.fillStyle = 'rgba(5, 10, 18, 0.72)';
          octx.fill();
          octx.strokeStyle = 'rgba(130, 245, 228, 0.14)';
          octx.lineWidth = 0.7;
          octx.stroke();
          octx.fillStyle = 'rgba(208, 250, 245, 0.96)';
          octx.fillText(labelText, lx, ly);
        }
        octx.restore();
      }
    }

    function renderWebGL2() {
      updateMetrics();
      const scale = viewR * zoom;
      const topFactor = smoothstep(0.66, 0.94, Math.abs(mat9[7]));
      // 随视口 R 和缩放温和收放：常规 1x 晶莹璀璨，缩小或手机端仍明亮清晰且不爆白
      const sizeMul = clamp(Math.sqrt((viewR * zoom) / 250.0), 0.56, 1.38);
      const edgeScale = clamp(Math.sqrt((viewR * zoom) / 250.0), 0.55, 1.15) * (state.highlightSet.size ? 0.58 : 1.0);
      const bloomNorm = bloomAge >= 0 ? clamp(bloomAge / BLOOM_DUR, 0, 1) : -1;

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      // 预乘色输出前改用正常 Alpha，并关闭深度测试，确保数千颗叠加星光通透璀璨
      gl.disable(gl.DEPTH_TEST);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      // 1) 轻盈双曲母线、三层极细轨道环、全量 16,637 边
      gl.useProgram(lineProg);
      gl.uniformMatrix3fv(locLine.uMat, false, mat9Col);
      gl.uniform2f(locLine.uCenter, viewCx, viewCy);
      gl.uniform2f(locLine.uView, width, height);
      gl.uniform1f(locLine.uScale, scale);
      if (locLine.aPos >= 0) gl.enableVertexAttribArray(locLine.aPos);
      if (locLine.aColor >= 0) gl.enableVertexAttribArray(locLine.aColor);
      if (locNode.aSize >= 0) gl.disableVertexAttribArray(locNode.aSize);
      if (locNode.aHi >= 0) gl.disableVertexAttribArray(locNode.aHi);
      if (locNode.aMajor >= 0) gl.disableVertexAttribArray(locNode.aMajor);
      if (locNode.aLayer >= 0) gl.disableVertexAttribArray(locNode.aLayer);

      gl.bindBuffer(gl.ARRAY_BUFFER, ribVbo);
      gl.vertexAttribPointer(locLine.aPos, 3, gl.FLOAT, false, 28, 0);
      gl.vertexAttribPointer(locLine.aColor, 4, gl.FLOAT, false, 28, 12);
      gl.uniform1f(locLine.uAlphaScale, (1.0 - 0.85 * topFactor) * edgeScale * state.dimAmbient * 1.45);
      gl.drawArrays(gl.LINES, 0, sculptLines.ribData.length / 7);

      gl.bindBuffer(gl.ARRAY_BUFFER, ringVbo);
      gl.vertexAttribPointer(locLine.aPos, 3, gl.FLOAT, false, 28, 0);
      gl.vertexAttribPointer(locLine.aColor, 4, gl.FLOAT, false, 28, 12);
      gl.uniform1f(locLine.uAlphaScale, (1.0 - 0.65 * topFactor) * edgeScale * 1.25);
      gl.drawArrays(gl.LINES, 0, sculptLines.ringData.length / 7);

      if (topFactor > 0.02) {
        gl.bindBuffer(gl.ARRAY_BUFFER, treeVbo);
        gl.vertexAttribPointer(locLine.aPos, 3, gl.FLOAT, false, 28, 0);
        gl.vertexAttribPointer(locLine.aColor, 4, gl.FLOAT, false, 28, 12);
        gl.uniform1f(locLine.uAlphaScale, topFactor * 1.45);
        gl.drawArrays(gl.LINES, 0, treeLines.length / 7);
      }

      gl.bindBuffer(gl.ARRAY_BUFFER, edgeVbo);
      gl.vertexAttribPointer(locLine.aPos, 3, gl.FLOAT, false, 28, 0);
      gl.vertexAttribPointer(locLine.aColor, 4, gl.FLOAT, false, 28, 12);
      gl.uniform1f(locLine.uAlphaScale, edgeScale * (1.0 - 0.55 * topFactor) * state.dimAmbient * 1.25);
      gl.drawArrays(gl.LINES, 0, validEdges * 2);

      // 2) 全量 5,043 星辰节点（正常 Alpha 碎钻核 + 丝滑柔晕，无白团过曝）
      gl.useProgram(nodeProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, nodeVbo);
      const stride = 40;
      gl.enableVertexAttribArray(locNode.aPos);   gl.vertexAttribPointer(locNode.aPos, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(locNode.aColor); gl.vertexAttribPointer(locNode.aColor, 3, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(locNode.aSize);  gl.vertexAttribPointer(locNode.aSize, 1, gl.FLOAT, false, stride, 24);
      gl.enableVertexAttribArray(locNode.aHi);    gl.vertexAttribPointer(locNode.aHi, 1, gl.FLOAT, false, stride, 28);
      gl.enableVertexAttribArray(locNode.aMajor); gl.vertexAttribPointer(locNode.aMajor, 1, gl.FLOAT, false, stride, 32);
      gl.enableVertexAttribArray(locNode.aLayer); gl.vertexAttribPointer(locNode.aLayer, 1, gl.FLOAT, false, stride, 36);
      gl.uniformMatrix3fv(locNode.uMat, false, mat9Col);
      gl.uniform2f(locNode.uCenter, viewCx, viewCy);
      gl.uniform2f(locNode.uView, width, height);
      gl.uniform1f(locNode.uScale, scale);
      gl.uniform1f(locNode.uDpr, dpr);
      gl.uniform1f(locNode.uSizeMul, sizeMul);
      gl.uniform1f(locNode.uDim, state.dimAmbient);
      gl.uniform1f(locNode.uTop, topFactor);
      gl.uniform1f(locNode.uBloom, bloomNorm);
      gl.drawArrays(gl.POINTS, 0, N);
    }

    function renderCanvas2D() {
      if (!ctx2d) return;
      if (projDirty) projectAll();
      ctx2d.clearRect(0, 0, width, height);
      ctx2d.globalAlpha = 0.028 * state.dimAmbient;
      ctx2d.strokeStyle = '#58c4df';
      ctx2d.lineWidth = 0.6;
      ctx2d.beginPath();
      for (let i = 0; i < validEdges; i++) {
        const a = edgeA[i] * 4, b = edgeB[i] * 4;
        ctx2d.moveTo(screenBuf[a], screenBuf[a + 1]);
        ctx2d.lineTo(screenBuf[b], screenBuf[b + 1]);
      }
      ctx2d.stroke();
      for (let li = 0; li < 6; li++) {
        const list = layersBucket[li];
        ctx2d.beginPath();
        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          const sx = screenBuf[idx * 4], sy = screenBuf[idx * 4 + 1];
          const r = Math.max(0.9, baseSize[idx] * 0.45);
          ctx2d.rect(sx - r, sy - r, r * 2, r * 2);
        }
        ctx2d.fillStyle = LAYER_HEX[li];
        ctx2d.globalAlpha = 0.82 * state.dimAmbient;
        ctx2d.fill();
      }
      ctx2d.globalAlpha = 1;
    }

    function renderFrame(timeSec = 0) {
      if (disposed) {
        return { renderer, wasmReady, preset: activePreset, nodeCount: 0, drawnNodes: 0, edgeCount: 0, drawnEdges: 0, coreScreen: { x: viewCx, y: viewCy } };
      }
      if (gl && !contextLost) renderWebGL2();
      else if (ctx2d) renderCanvas2D();
      if (projDirty) projectAll();
      drawOverlay(timeSec);
      return {
        renderer,
        wasmReady,
        preset: activePreset,
        nodeCount: N,
        drawnNodes: N,
        edgeCount: validEdges,
        drawnEdges: validEdges,
        coreScreen: { x: screenBuf[coreIdx * 4] || viewCx, y: screenBuf[coreIdx * 4 + 1] || viewCy }
      };
    }

    function hitTest(clientX, clientY) {
      const rect = canvas?.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0, width, height };
      const lx = (clientX - rect.left) * (width / Math.max(1, rect.width));
      const ly = (clientY - rect.top) * (height / Math.max(1, rect.height));
      const res = projectAll(lx, ly, 13);
      hoveredIdx = res.hit;
      if (hoveredIdx < 0 || hoveredIdx >= N) return null;
      const row = nodes[hoveredIdx];
      const li = layerArr[hoveredIdx];
      const title = String(row.length >= 9 ? row[8] : (row[6] || row[0]));
      return {
        id: String(row[0]),
        layer: LAYER_KEYS[li],
        layerLabel: layersMeta[li]?.label || LAYER_KEYS[li],
        title,
        typeLabel: typesMeta[row[2] | 0] || '',
        claim: claims[String(row[0])] || ''
      };
    }

    if (typeof window !== 'undefined' && typeof window.loadXzyBloodKernel === 'function') {
      Promise.resolve()
        .then(() => window.loadXzyBloodKernel())
        .then(k => {
          if (disposed) return;
          if (k && k.ready) {
            wasm = k;
            wasmReady = true;
            if (typeof options.onWasmReady === 'function') options.onWasmReady(true);
          }
        })
        .catch(() => {});
    }

    resize(canvas?.clientWidth || width, canvas?.clientHeight || height, typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1);

    return {
      resize,
      rotateBy,
      spinLocalY,
      panBy,
      zoomAt,
      setViewPreset,
      setCamera,
      setCameraTarget,
      impulse,
      stepCamera,
      focusDomain,
      triggerBloom,
      traceFromNodes,
      setState,
      renderFrame,
      hitTest,
      getCamera: () => ({ zoom, panX, panY, preset: activePreset, mat: Array.from(mat9), matCol: Array.from(mat9Col) }),
      getStats: () => ({
        renderer, wasmReady, preset: activePreset,
        nodeCount: N, edgeCount: validEdges,
        activeHighlightCount: state.highlightSet.size,
        activeEdgeCount: activeEdgePairs.length
      }),
      dispose() {
        if (disposed) return;
        disposed = true;
        if (canvas && typeof canvas.removeEventListener === 'function') {
          canvas.removeEventListener('webglcontextlost', onContextLost);
          canvas.removeEventListener('webglcontextrestored', onContextRestored);
        }
        if (gl && !contextLost) {
          [nodeVbo, edgeVbo, ribVbo, ringVbo, treeVbo].forEach(b => { if (b) gl.deleteBuffer(b); });
          if (nodeProg) gl.deleteProgram(nodeProg);
          if (lineProg) gl.deleteProgram(lineProg);
        }
        gl = null;
        ctx2d = null;
        octx = null;
        overlayCanvas?.remove?.();
        overlayCanvas = null;
        wasm = null;
        wasmReady = false;
        state.highlightSet.clear();
        state.highlightNodeIds = [];
        activeEdgePairs.length = 0;
        idToIdx.clear();
        layersBucket.forEach(a => { a.length = 0; });
        bgStars.length = 0;
        screenBuf = new Float32Array(0);
        nodeUploadBuf = new Float32Array(0);
      }
    };
  };
})();
