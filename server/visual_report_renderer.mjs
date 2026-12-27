const STAR_SVG = '<svg aria-hidden="true" viewBox="0 0 32 32" class="spark"><path fill="currentColor" d="M16 0Q17 15 32 16Q17 17 16 32Q15 17 0 16Q15 15 16 0Z"/></svg>';
const SHIELD_SVG = '<svg aria-hidden="true" viewBox="0 0 24 24" class="safety-ico"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M12 3l7 3v5.4c0 4.4-2.9 8.2-7 9.6-4.1-1.4-7-5.2-7-9.6V6l7-3Z"/><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M12 8.2v4.6M12 16.1h.01"/></svg>';
const ANALYSIS_MODE_LABELS = Object.freeze({
  relationship: '关系深度档案',
  relationship_analysis: '关系深度档案',
  analyze_relationship: '关系深度档案',
  generate_relationship_report: '关系深度档案',
  answer_relationship_question: '关系深度档案',
  conflict: '冲突复盘档案',
  conflict_analysis: '冲突复盘档案',
  analyze_conflict: '冲突复盘档案',
  decision: '决策评估档案',
  decision_review: '决策评估档案',
  review_decision: '决策评估档案',
  change: '长期变化档案',
  longitudinal: '长期变化档案',
  evaluate_relationship_change: '长期变化档案'
});
const DEFAULT_HIGH_RISK_SAFETY_NOTICE = '当前内容出现高风险安全信号。请把人身与心理安全放在第一位：若此刻面临威胁或危险，立即离开现场并联系当地紧急求助渠道（110 / 120）或可信亲友；必要时尽快联系妇联、社区或专业心理与法律援助。';
const HIGH_RISK_GUIDE_STEPS = Object.freeze([
  { num: '01', title: '优先离开危险现场', desc: '当出现推搡、威胁、摔砸或强行拦阻时，先停止争辩与讲道理，尽快带着重要证件和孩子走到安全、有人流的地方。' },
  { num: '02', title: '联系可信的人与求助渠道', desc: '第一时间告诉信得过的亲友、邻居或社区工作人员，告知你所在位置；若人身安全受威胁，直接拨打 110 或急救 120。' },
  { num: '03', title: '低调保存真实记录', desc: '在安全前提下备份聊天截图、伤情照片、就医单据与财务凭证；不要为了留证留在冲突现场，也避免在对方可查看的设备里暴露去向。' },
  { num: '04', title: '寻求专业援助与过渡安排', desc: '尽快联系当地妇联（12338）、法律援助或正规医院与心理支持，评估安全住处、照护与权益保护。不必独自扛住这一步。' }
]);

const EXT_RE = new RegExp('h' + 't' + 't' + 'p' + 's?' + ':' + '//' + '[^\\s<>"]*', 'gi');

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function scrubExternal(value) {
  return String(value).replace(EXT_RE, '［外链已省略］');
}

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toText(value, fallback = '') {
  if (value == null) return fallback;
  if (typeof value === 'string') return value.trim() ? value : fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : fallback;
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) {
    const joined = value.map(item => toText(item, '')).filter(Boolean).join(' / ');
    return joined || fallback;
  }
  if (typeof value === 'object') {
    const keys = ['text', 'label', 'value', 'title', 'name', 'desc', 'description', 'content', 'quote', 'phrase', 'verdict', 'summary'];
    for (const key of keys) {
      if (value[key] != null) {
        const found = toText(value[key], '');
        if (found) return found;
      }
    }
  }
  return fallback;
}

function esc(value, fallback = '') {
  return escapeHtml(scrubExternal(toText(value, fallback)));
}

function pickText(values, fallback = '') {
  for (const value of values) {
    const text = toText(value, '');
    if (text) return text;
  }
  return fallback;
}

function normalizeList(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    if (Array.isArray(value.items)) return value.items;
    if (Array.isArray(value.cards)) return value.cards;
    if (Array.isArray(value.rows)) return value.rows;
    if (Array.isArray(value.nodes)) return value.nodes;
    if (Array.isArray(value.list)) return value.list;
  }
  return [];
}

function listOf(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) return [value];
  if (value && typeof value === 'object') {
    if (Array.isArray(value.items)) return value.items;
    if (Array.isArray(value.points)) return value.points;
    if (Array.isArray(value.steps)) return value.steps;
    if (Array.isArray(value.list)) return value.list;
  }
  return [];
}

function pathList(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    if (Array.isArray(value.items)) return value.items;
    const keys = ['a', 'b', 'stay', 'leave', 'left', 'right', 'observe', 'separate'];
    const out = [];
    for (const key of keys) {
      if (value[key] != null) out.push(value[key]);
    }
    if (out.length) return out;
  }
  return [];
}

function safeNum(value, fallback = 0) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clampNum(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function two(value) {
  return String(Math.max(0, Math.trunc(safeNum(value, 0)))).padStart(2, '0');
}

function formatInline(value, fallback = '') {
  return esc(value, fallback).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function formatHeadline(value, fallback = '') {
  let text = esc(value, fallback);
  text = text.replace(/\*\*([^*]+)\*\*/g, '<em>$1</em>');
  text = text.replace(/\r?\n/g, '<br>');
  if (text.indexOf('<br>') === -1) {
    const comma = text.indexOf('，');
    if (comma > 0 && comma < text.length - 1 && text.length > 16) {
      text = text.slice(0, comma + 1) + '<br>' + text.slice(comma + 1);
    }
  }
  return text;
}

function formatSubtitle(value, fallback = '') {
  let text = esc(value, fallback);
  if (!text) return '';
  text = text.replace(/\r?\n/g, '<br>');
  if (text.indexOf('<br>') === -1) {
    if (/(背后，)(?=其实)/.test(text)) {
      text = text.replace(/(——)/, '<span class="sub-dash-br"></span>$1').replace(/(背后，)(?=其实)/, '$1<span class="sub-desk-br"></span>');
    } else if (text.length > 22) {
      const dash = text.indexOf('——');
      if (dash >= 10 && dash <= text.length - 8) {
        text = text.slice(0, dash) + '<span class="sub-desk-br"></span>' + text.slice(dash);
      } else {
        const mid = text.length / 2;
        let best = -1;
        let pos = text.indexOf('，');
        while (pos !== -1) {
          if (pos >= 6 && pos < text.length - 4) {
            if (best === -1 || Math.abs(pos - mid) < Math.abs(best - mid)) best = pos;
          }
          pos = text.indexOf('，', pos + 1);
        }
        if (best !== -1) text = text.slice(0, best + 1) + '<span class="sub-desk-br"></span>' + text.slice(best + 1);
      }
    }
  }
  return text;
}

function formatClosingQuote(value, fallback = '') {
  let text = esc(value, fallback);
  text = text.replace(/\*\*([^*]+)\*\*/g, '<em>$1</em>');
  text = text.replace(/\r?\n/g, '<br>');
  if (text.indexOf('<br>') === -1) {
    const comma = text.indexOf('，');
    if (comma > 0 && comma < text.length - 1 && text.length > 14) {
      text = text.slice(0, comma + 1) + '<br>' + text.slice(comma + 1);
    }
  }
  return text;
}

function jsStringLiteral(value) {
  return JSON.stringify(String(value))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderMarkdown(lines, tocEntries) {
  const out = [];
  let listOpen = false;
  let quoteOpen = false;
  const flush = () => {
    if (listOpen) {
      out.push('</ul>');
      listOpen = false;
    }
    if (quoteOpen) {
      out.push('</blockquote>');
      quoteOpen = false;
    }
  };
  for (const line of lines) {
    if (/^>/.test(line)) {
      if (!quoteOpen) {
        flush();
        out.push('<blockquote>');
        quoteOpen = true;
      }
      const content = line.replace(/^>\s?/, '');
      if (content) out.push('<p>' + formatInline(content) + '</p>');
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (!listOpen) {
        flush();
        out.push('<ul>');
        listOpen = true;
      }
      out.push('<li>' + formatInline(line.replace(/^[-*]\s+/, '')) + '</li>');
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      const raw = heading[2];
      const idx = tocEntries.length;
      tocEntries.push({ level, text: raw, idx });
      const tag = 'h' + (level + 1);
      out.push('<' + tag + ' id="md-h-' + idx + '" data-toc-index="' + idx + '" tabindex="-1" class="md-heading md-h' + level + '">' + formatInline(raw) + '</' + tag + '>');
      continue;
    }
    flush();
    out.push('<p>' + formatInline(line) + '</p>');
  }
  flush();
  return out.join('\n');
}

const CSS = String.raw`
:root{color-scheme:dark;--bg-base:#07111E;--text-primary:#FBF7EE;--text-body:#E6EEF0;--text-secondary:#CFE0E3;--text-muted:#B9CDD2;--gold:#F6D49B;--gold-core:#FFD58A;--gold-warm:#F5A65B;--teal:#86E8D8;--cyan-glow:#8AE3FF;--cyan-soft:#7CD8F0;--violet:#C8B6FF;--glass:linear-gradient(180deg,rgba(13,34,48,.90),rgba(8,21,32,.94));--glass-border:rgba(198,226,230,.19);--glass-hi:inset 0 1px 0 rgba(255,255,255,.14),inset 0 0 0 1px rgba(255,255,255,.03);--glass-shadow:0 24px 64px rgba(2,8,16,.52);--hairline:rgba(207,224,227,.22);--font-serif:"Songti SC","STSong","华文宋体","Noto Serif CJK SC","Source Han Serif SC","SimSun","宋体",serif;--font-sans:"PingFang SC","Hiragino Sans GB","Microsoft YaHei UI","Microsoft YaHei","微软雅黑","Noto Sans CJK SC","Source Han Sans SC",sans-serif;--font-num:"Iowan Old Style","Baskerville","Georgia","Songti SC",serif;--top:calc(58px + env(safe-area-inset-top,0px));--side:clamp(16px,6.2vw,96px);--in:clamp(18px,2.5vw,34px);--ease:cubic-bezier(.21,.72,.24,1);--bg:213}
*{box-sizing:border-box}
html{background:var(--bg-base);scroll-behavior:auto}
html,body{max-width:100%;overflow-x:hidden}
body{margin:0;color:var(--text-body);font:400 16px/1.75 var(--font-sans);overflow-wrap:anywhere;line-break:strict}
h1,h2,h3,h4,p,ul,blockquote{margin:0}
h1,h2,h3{font-weight:600;text-wrap:balance}
a,button,input,label,select{cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
a,button,select{font:inherit;color:inherit;background:none;text-decoration:none;border:0;padding:0}
a,button,select,label{transition:background-color .25s,border-color .25s,color .25s}
a:focus-visible,button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid var(--gold);outline-offset:3px;border-radius:8px}
a{display:inline-flex;align-items:center;justify-content:center;min-height:44px}
button{min-height:44px}
[hidden]{display:none!important}
.skip{position:fixed;left:12px;top:-80px;z-index:30;padding:10px 16px;border-radius:999px;background:#13263A;color:var(--gold);border:1px solid var(--gold);font-size:14px}
.skip:focus{top:12px}
.sky{position:fixed;inset:0;z-index:-1;overflow:hidden;background:var(--bg-base);pointer-events:none}
.sky .layer,.sky svg,.sky:before,.sky:after{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.sky .layer{display:none}
.sky .layer.l0,.sky .layer.is-on{display:block}
.sky .layer.l0{background:radial-gradient(900px 620px at 69% 46%,rgba(246,212,155,.10),transparent 62%),radial-gradient(680px 480px at 20% 16%,rgba(134,232,216,.06),transparent 70%),linear-gradient(160deg,#07111E 0%,#0B1D2E 52%,#0C2433 100%)}
.sky .layer.l1{background:radial-gradient(760px 520px at 78% 30%,rgba(134,232,216,.11),transparent 66%),radial-gradient(580px 460px at 22% 72%,rgba(246,212,155,.05),transparent 72%),linear-gradient(165deg,#07111E 0%,#0B202E 58%,#0C2635 100%)}
.sky .layer.l2{background:radial-gradient(640px 720px at 24% 62%,rgba(246,212,155,.10),transparent 68%),radial-gradient(640px 720px at 78% 58%,rgba(134,232,216,.10),transparent 68%),linear-gradient(155deg,#0B1622 0%,#0E1E2A 55%,#0B1A24 100%)}
.sky .layer.l3{background:radial-gradient(720px 620px at 32% 50%,rgba(200,182,255,.10),transparent 66%),radial-gradient(520px 420px at 72% 38%,rgba(246,212,155,.06),transparent 70%),linear-gradient(160deg,#080E1F 0%,#11162E 58%,#0B1A29 100%)}
.sky .layer.l4{background:radial-gradient(680px 560px at 38% 44%,rgba(138,227,255,.11),transparent 66%),radial-gradient(460px 420px at 68% 56%,rgba(245,166,91,.08),transparent 70%),linear-gradient(160deg,#070E1D 0%,#0B1930 55%,#0A1A2A 100%)}
.sky .layer.l5{background:radial-gradient(620px 680px at 22% 36%,rgba(245,166,91,.10),transparent 66%),radial-gradient(620px 680px at 78% 36%,rgba(110,210,235,.10),transparent 66%),linear-gradient(160deg,#091320 0%,#0D2030 55%,#0A1826 100%)}
.sky .layer.l6{background:radial-gradient(760px 620px at 30% 30%,rgba(134,232,216,.12),transparent 68%),radial-gradient(560px 480px at 78% 70%,rgba(245,166,91,.08),transparent 70%),linear-gradient(160deg,#081721 0%,#0D2530 52%,#0C1E28 100%)}
.sky .layer.l7{background:radial-gradient(860px 640px at 50% 20%,rgba(245,166,91,.13),transparent 64%),radial-gradient(600px 520px at 78% 78%,rgba(138,227,255,.07),transparent 70%),linear-gradient(165deg,#07111E 0%,#0B1928 56%,#10202C 100%)}
.sky svg{display:block}
.sky:before{content:"";background-image:radial-gradient(1px 1px at 20% 30%,rgba(230,244,252,.36) 50%,transparent),radial-gradient(1.5px 1.5px at 70% 60%,rgba(138,227,255,.26) 50%,transparent),radial-gradient(ellipse at 50% 18%,rgba(245,166,91,.06),transparent 60%);background-size:180px 180px,410px 410px,100% 100%}
.sky:after{content:"";background:radial-gradient(ellipse at 75% 90%,rgba(16,46,77,.19),transparent 68%)}
.spark{width:22px;height:22px;color:var(--gold);flex-shrink:0}
.top{position:fixed;inset:0 0 auto;height:var(--top);display:flex;align-items:center;justify-content:space-between;z-index:5;padding:env(safe-area-inset-top,0px) clamp(14px,4.6vw,94px) 0;background:rgba(11,24,36,.62);backdrop-filter:saturate(160%) blur(20px);border-bottom:1px solid rgba(255,255,255,.09);box-shadow:inset 0 1px 0 rgba(255,255,255,.05),0 8px 24px rgba(0,0,0,.28);font-size:15px}
.brand{gap:9px;letter-spacing:.14em;font-weight:600;font-size:17px;color:var(--text-primary);max-width:44vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.brand .spark{width:24px;height:24px}
.read{gap:6px;font-size:14px;color:var(--teal);white-space:nowrap;min-height:44px;display:inline-flex;align-items:center;justify-content:center}
.read span{font-size:17px;line-height:1}
.top .read{color:var(--gold-core)}
#here{position:absolute;left:50%;transform:translateX(-50%);letter-spacing:.18em;color:var(--text-secondary);font:14px/1.3 var(--font-num);font-variant-numeric:tabular-nums;white-space:nowrap}
.dots{position:fixed;right:1.25vw;top:calc(50% + var(--top)/2);transform:translateY(-50%);z-index:4;display:grid}
.dots a{width:44px;min-height:clamp(28px,5.3vh,46px);position:relative}
.dots a:before{content:"";height:6px;width:6px;border-radius:99px;background:rgba(184,207,219,.42);transition:.32s var(--ease)}
.dots a[aria-current]:before{height:22px;border-radius:3px;background:linear-gradient(180deg,var(--gold-core),var(--gold-warm));box-shadow:0 0 12px rgba(245,166,91,.7)}
.dots span{position:absolute;white-space:nowrap;right:42px;visibility:hidden;background:#14243D;color:var(--text-primary);padding:6px 12px;font-size:14px;border-radius:10px}
.dots a:is(:hover,:focus-visible) span{visibility:visible}
.slide{--accent:var(--teal);position:relative;display:grid;align-items:center;min-height:100vh;min-height:100svh;padding:calc(var(--top) + clamp(16px,3vh,42px)) var(--side) clamp(32px,6vh,72px);scroll-snap-align:start;overflow:visible}
.slide *{min-width:0}
.slide--ledger{--accent:var(--gold)}
.slide--cycle{--accent:var(--violet)}
.slide--breaches,.slide--mirrors{--accent:var(--cyan-glow)}
.slide--paths{--accent:var(--gold-warm)}
.slide--scripts{--accent:var(--teal)}
.slide--anchors,.slide--closing{--accent:var(--gold-core)}
.frame{width:min(1100px,100%);margin:auto}
.eyebrow{display:flex;align-items:center;gap:12px;color:var(--accent);font:500 13px/1.4 var(--font-sans);letter-spacing:.18em;margin-bottom:10px;flex-wrap:wrap}
.eyebrow.center{display:inline-grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;width:min(320px,100%);margin:0 auto 14px;text-align:center}
.eyebrow.center>span:first-child{text-align:right;text-indent:.18em}
.eyebrow.center>span:last-child{text-align:left}
.eyebrow.center>i{width:38px}
.eyebrow i{width:34px;height:1px;background:currentColor;box-shadow:0 0 8px currentColor;flex:0 0 auto}
.frame>h2{font:600 clamp(30px,3.4vw,50px)/1.28 var(--font-serif);letter-spacing:.015em;color:var(--text-primary);text-shadow:0 2px 24px rgba(7,17,30,.6);margin-bottom:12px}
.slide-sub{color:var(--text-muted);font:400 15px/1.65 var(--font-sans);letter-spacing:.03em;max-width:780px;margin:0 0 24px}
h3{font-weight:600;text-wrap:balance}
h4,.label{font:500 13px/1.4 var(--font-sans);letter-spacing:.14em;color:var(--accent);margin-bottom:8px}
.details{min-width:0}
[data-detail]{padding:var(--in);min-width:0}
[data-detail]+[data-detail]{border-top:1px solid var(--hairline)}
.ready [data-detail]{display:none}
.ready [data-detail].picked{display:block;animation:arrive .35s var(--ease)}
@keyframes arrive{from{transform:translateY(5px)}to{transform:translateY(0)}}
.choices{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:22px}
.choices button,.mirror-tabs button,.script-tabs button{border:1px solid var(--hairline);border-radius:999px;padding:7px 14px;min-height:40px;background:rgba(12,30,44,.52);color:var(--text-secondary);font:500 13px/1.35 var(--font-sans);letter-spacing:.04em}
.choices button[aria-pressed=true],.mirror-tabs button[aria-pressed=true]{border-color:var(--gold);color:var(--gold-core);background:rgba(246,212,155,.08)}
@media(hover:hover){.choices button:hover,.mirror-tabs button:hover,.script-tabs button:hover,.anchor-card:hover{border-color:var(--accent)}a:hover,#close:hover{color:var(--gold-core)}}
.empty-card,.empty-note{padding:22px;border:1px dashed var(--hairline);border-radius:18px;background:rgba(255,255,255,.025);color:var(--text-secondary);font:400 15px/1.7 var(--font-sans)}
.slide--cover .frame{width:min(1200px,100%)}
#cover{display:grid;grid-template-columns:46% 54%;align-items:center;position:relative}
.coverCopy{position:relative;z-index:2;padding-right:clamp(0px,2vw,24px)}
.cover-eyebrow{display:flex;align-items:center;gap:12px;color:var(--text-secondary);font:500 13px/1.4 var(--font-sans);letter-spacing:.18em;margin-bottom:24px;flex-wrap:wrap}
.cover-eyebrow .spark{color:var(--gold)}
.cover-eyebrow i{width:34px;height:1px;background:var(--hairline);flex:0 0 auto}
.cover-title{font:600 clamp(34px,4.5vw,58px)/1.22 var(--font-serif);letter-spacing:.015em;color:var(--text-primary);text-shadow:0 2px 24px rgba(7,17,30,.6)}
.cover-title em{font-style:normal;color:var(--gold);letter-spacing:.04em}
.cover-sub{margin-top:20px;font:400 17px/1.72 var(--font-sans);letter-spacing:.025em;color:var(--text-secondary);max-width:58ch;text-wrap:pretty}
.sub-desk-br{display:block;height:0}
.sub-dash-br{display:inline}
.cover-answer{margin-top:18px;padding-left:14px;border-left:2px solid rgba(246,212,155,.55);font:400 15px/1.75 var(--font-serif);color:var(--text-secondary);max-width:520px}
.safety-banner{display:flex;align-items:flex-start;gap:10px;padding:11px 14px;border-radius:14px;border:1px solid rgba(134,232,216,.28);background:linear-gradient(100deg,rgba(12,32,44,.92),rgba(10,24,36,.95));box-shadow:inset 0 1px 0 rgba(255,255,255,.06);color:var(--text-body);font:400 13.5px/1.62 var(--font-sans);text-align:left;position:relative;z-index:2;text-wrap:pretty}
.safety-banner--high{border-color:rgba(245,166,91,.48);background:linear-gradient(100deg,rgba(44,29,22,.92),rgba(18,24,34,.95))}
.safety-banner .safety-ico{width:17px;height:17px;color:var(--teal);flex:0 0 auto;margin-top:2px}
.safety-banner--high .safety-ico{color:var(--gold-warm)}
.safety-banner strong{display:inline;color:var(--teal);font-weight:600;margin-right:6px;letter-spacing:.04em}
.safety-banner--high strong{color:var(--gold-core)}
.cover-safety{margin:0 0 18px;max-width:520px}
.safety-guide-panel{border-radius:22px;background:var(--glass);border:1px solid rgba(245,166,91,.36);border-top:2px solid var(--gold-warm);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(20px);padding:clamp(18px,2.8vw,28px)}
.safety-guide-intro{margin:0 0 16px;padding:12px 16px;border-radius:14px;border:1px solid rgba(245,166,91,.34);background:linear-gradient(100deg,rgba(44,29,22,.88),rgba(18,24,34,.94));color:var(--text-primary);font:400 14.5px/1.68 var(--font-sans);text-wrap:pretty}
.safety-guide-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.safety-guide-card{padding:14px 16px;border-radius:14px;border:1px solid var(--hairline);background:rgba(255,255,255,.03);display:flex;flex-direction:column;gap:6px}
.safety-guide-card .sg-head{display:flex;align-items:baseline;gap:8px}
.safety-guide-card .sg-num{font:600 12px/1 var(--font-num);color:var(--gold-warm);letter-spacing:.08em}
.safety-guide-card h3{font:600 16px/1.4 var(--font-serif);color:var(--text-primary)}
.safety-guide-card p{font:400 14px/1.64 var(--font-sans);color:var(--text-secondary);text-wrap:pretty}
@media(max-width:640px){.safety-guide-grid{grid-template-columns:1fr}}
.closing-safety{max-width:860px;margin:10px auto 0;padding:8px 14px;font-size:12.5px;line-height:1.5}
.keepsake:has(.closing-safety){padding-top:16px;padding-bottom:14px}
.keepsake:has(.closing-safety) .closing-star{margin-bottom:6px}
.keepsake:has(.closing-safety) .closing-star .spark{width:40px;height:40px}
.keepsake:has(.closing-safety) .eyebrow.center{margin-bottom:8px}
.keepsake:has(.closing-safety) .anchor-block{margin-bottom:10px}
.keepsake:has(.closing-safety) .anchor-progress{margin:2px auto 8px}
.keepsake:has(.closing-safety) .anchor-card{padding:8px 12px}
.keepsake:has(.closing-safety) .closing-quote{font-size:clamp(20px,2.2vw,28px);margin:4px auto 4px}
.keepsake:has(.closing-safety) .closing-questions{margin-top:8px}
.keepsake:has(.closing-safety) .closing-questions p{padding:7px 12px;font-size:12px}
.keepsake:has(.closing-safety) .ray{margin:8px auto}
.cover-stats{width:min(520px,100%);border-top:1px solid var(--hairline);padding-top:20px;margin-top:clamp(34px,7vh,78px);display:flex;flex-wrap:wrap;row-gap:16px}
.cover-stats .stat{position:relative;padding-left:18px;flex:1 1 120px;min-width:96px}
.cover-stats .stat:first-child{padding-left:0}
.cover-stats .stat+.stat:before{content:"";position:absolute;left:0;top:2px;width:1px;height:18px;background:var(--hairline)}
.cover-stats .stat>span{display:block;font:500 13px/1.3 var(--font-sans);letter-spacing:.14em;color:var(--text-secondary);margin-bottom:10px}
.cover-stats .metric{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.cover-stats strong{font:400 clamp(38px,4.4vw,54px)/1 var(--font-num);color:var(--gold);font-variant-numeric:lining-nums tabular-nums}
.cover-stats small{font:400 14px var(--font-sans);color:var(--text-secondary)}
.cover-art{width:100%;max-width:620px;display:block;margin-left:-4%;-webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 14%,#000 88%,transparent 100%);mask-image:linear-gradient(90deg,transparent 0%,#000 14%,#000 88%,transparent 100%)}
.cover-art .ripples{transform-box:view-box;transform-origin:320px 520px}
.start{margin:clamp(18px,4vh,36px) 0 0;width:max-content;align-items:center;gap:12px;color:var(--teal);letter-spacing:.18em;font:500 14px var(--font-sans)}
.start span{display:inline-block;font-size:18px}
.timeline-top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin:0 0 8px}
.scale-note{font:500 12px/1.4 var(--font-sans);letter-spacing:.14em;color:var(--text-muted)}
.river-nav{display:flex;gap:8px;flex-wrap:wrap}
.river-nav .step{border:1px solid var(--hairline);border-radius:999px;padding:6px 14px;color:var(--text-secondary);font:500 13px var(--font-sans);min-height:38px;background:rgba(16,42,56,.45)}
.river-nav .step:hover{color:var(--gold-core);border-color:var(--gold)}
.river-shell{position:relative}
.river-wrap{overflow-x:auto;overflow-y:hidden;scrollbar-width:none;padding:10px 0 6px;border-radius:18px;scroll-padding:0 36px}
.river-wrap::-webkit-scrollbar{display:none}
.river-shell.has-scroll-right .river-wrap{-webkit-mask-image:linear-gradient(90deg,#000 0%,#000 calc(100% - 64px),transparent 100%);mask-image:linear-gradient(90deg,#000 0%,#000 calc(100% - 64px),transparent 100%)}
.river-shell.has-scroll-left .river-wrap{-webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 52px,#000 100%);mask-image:linear-gradient(90deg,transparent 0%,#000 52px,#000 100%)}
.river-shell.has-scroll-left.has-scroll-right .river-wrap{-webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 52px,#000 calc(100% - 64px),transparent 100%);mask-image:linear-gradient(90deg,transparent 0%,#000 52px,#000 calc(100% - 64px),transparent 100%)}
.river-fade{display:none!important}
.rail-scroll{position:relative;width:var(--rail-w,1080px);max-width:none;height:300px;margin:0 auto;--active-x:60px;--lift:0px}
.safety-svg{position:absolute;left:0;top:0;width:var(--rail-w,1080px);height:96px;overflow:visible}
.safety-dot{fill:#9FD9D2;stroke:#07111E;stroke-width:1.5;transition:fill .25s,stroke .25s,r .25s}
.safety-dot.is-active{fill:#FFD58A;stroke:#FFD58A;stroke-width:2.5}
.river-svg{position:absolute;left:0;top:96px;width:var(--rail-w,1080px);height:180px;overflow:visible;transform:translateY(var(--lift));transition:transform .3s var(--ease)}
.river-plumb{position:absolute;left:var(--active-x);top:194px;width:1px;height:44px;background:linear-gradient(var(--gold),transparent);box-shadow:0 0 10px rgba(246,212,155,.5);pointer-events:none;transition:left .3s var(--ease)}
.river-plumb:after{content:"";position:absolute;bottom:-3px;left:-3px;width:7px;height:7px;background:var(--gold);transform:rotate(45deg);box-shadow:0 0 10px rgba(246,212,155,.7)}
.rail-scroll>button{position:absolute;left:var(--x);top:166px;width:96px;height:44px;margin-left:-48px;border:0;background:none;padding:0;min-height:44px}
.rail-scroll .dot{position:absolute;left:50%;top:50%;width:10px;height:10px;margin:-5px;border-radius:50%;border:2px solid var(--teal);background:var(--bg-base);transition:transform .25s,box-shadow .25s,background .25s,width .25s,height .25s,margin .25s}
.rail-scroll .idx{position:absolute;left:0;right:0;top:48px;text-align:center;font:600 11px var(--font-num);color:var(--text-secondary);letter-spacing:.08em}
.rail-scroll .lbl{position:absolute;left:-12px;right:-12px;top:-32px;text-align:center;font:500 12px/1.3 var(--font-sans);color:var(--text-secondary);white-space:normal}
.rail-scroll>button:nth-of-type(even) .lbl{top:auto;bottom:-32px}
.rail-scroll>button:nth-of-type(even) .idx{top:-28px}
.rail-scroll>button.is-active .dot,.rail-scroll>button[aria-pressed=true] .dot{width:14px;height:14px;margin:-7px;background:var(--gold);border-color:var(--gold);box-shadow:0 0 0 6px rgba(246,212,155,.16),0 0 22px rgba(246,212,155,.55)}
.rail-scroll>button[aria-pressed=true] .lbl{color:var(--text-primary);font-weight:600}
.rail-scroll>button[aria-pressed=true] .idx{color:var(--gold)}
.timeline-card{margin-top:14px;border-radius:20px;background:var(--glass);border:1px solid var(--glass-border);border-top-color:rgba(134,232,216,.34);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(20px) saturate(120%)}
.timeline-card [data-detail]{padding:clamp(20px,3vw,34px)}
.detail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px}
.timeline-card h3{font:600 clamp(22px,2.4vw,28px)/1.3 var(--font-serif);color:var(--text-primary)}
.score-pill{display:inline-flex;align-items:center;min-height:30px;padding:4px 12px;border-radius:999px;border:1px solid rgba(246,212,155,.36);background:rgba(246,212,155,.08);color:var(--gold-core);font:500 12px/1.4 var(--font-num);letter-spacing:.06em;white-space:nowrap}
.split{display:grid;grid-template-columns:1fr 1fr;gap:calc(2 * var(--in))}
.pair{min-width:0;position:relative}
.pair p{font:400 16px/1.75 var(--text-body);text-wrap:pretty}
.split .pair+.pair:before{content:"";position:absolute;top:4px;bottom:4px;left:calc(-1 * var(--in));width:1px;background:var(--hairline)}
.split .pair:nth-child(2) h4{color:var(--cyan-glow)}
.ledger-tabs{display:flex;gap:clamp(12px,2vw,28px);border-bottom:1px solid var(--hairline);margin-bottom:22px;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}
.ledger-tabs::-webkit-scrollbar{display:none}
.ledger-tabs button{border:0;border-bottom:2px solid transparent;border-radius:0;background:none;padding:0 2px 12px;font:500 14px var(--font-sans);letter-spacing:.06em;color:var(--text-secondary);white-space:nowrap;min-height:44px}
.ledger-tabs button[aria-pressed=true]{border-bottom-color:var(--gold);color:var(--gold);background:none;box-shadow:none}
.ledger-dim{font:600 clamp(22px,2.4vw,28px)/1.3 var(--font-serif);color:var(--text-primary);margin-bottom:14px}
.ledger-sheet{display:grid;grid-template-columns:1fr 1px 1fr;background:var(--glass);border:1px solid var(--glass-border);border-radius:20px 20px 0 0;box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(20px) saturate(120%);overflow:hidden}
.ledger-side{padding:clamp(20px,3vw,38px);position:relative}
.ledger-side.her{background:linear-gradient(90deg,rgba(246,212,155,.07),transparent 70%)}
.ledger-side.him{background:linear-gradient(270deg,rgba(134,232,216,.07),transparent 70%)}
.side-head{font:600 22px var(--font-serif);letter-spacing:.12em;margin-bottom:14px}
.ledger-side.her .side-head{color:var(--gold);padding-left:14px;border-left:3px solid var(--gold)}
.ledger-side.him .side-head{color:var(--teal);padding-right:14px;border-right:2px solid var(--teal);text-align:right}
.ledger-side p{font:400 17px/1.75 var(--text-body)}
.ledger-spine{background:rgba(255,255,255,.06);box-shadow:inset 1px 0 0 rgba(255,255,255,.05),inset -1px 0 0 rgba(0,0,0,.25)}
.ledger-gap{margin-top:12px;padding:18px 28px;border-radius:0 16px 16px 0;background:linear-gradient(90deg,rgba(246,212,155,.12),rgba(134,232,216,.10));border:1px solid rgba(246,212,155,.34);border-left:4px solid var(--gold);border-top-style:dashed;box-shadow:0 0 36px rgba(246,212,155,.10);display:grid;grid-template-columns:1fr auto;align-items:center;gap:20px}
.gap-line{display:flex;align-items:baseline;gap:16px;flex-wrap:wrap}
.ledger-gap .tag{font:500 13px var(--font-sans);letter-spacing:.16em;color:var(--gold)}
.ledger-gap .txt{font:400 16px var(--text-body)}
.visual{display:grid;grid-template-columns:minmax(0,1.02fr) minmax(0,1fr);gap:clamp(20px,4vw,64px);align-items:center}
.map{position:relative;width:100%;max-width:540px;margin:auto;aspect-ratio:1/1;--node-w:132px}
.map-svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.core-halo{position:absolute;left:50%;top:50%;width:96px;height:96px;margin:-48px;border-radius:50%;background:radial-gradient(circle,rgba(246,212,155,.18),transparent 70%);pointer-events:none}
.map .core{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:var(--gold);font:500 15px var(--font-serif);letter-spacing:.18em;text-align:center;white-space:nowrap;z-index:2}
.core .spark{display:block;width:34px;height:34px;margin:0 auto 8px;filter:drop-shadow(0 0 14px rgba(246,212,155,.55))}
.cycle-node{position:absolute;transform:translate(-50%,-50%);width:min(var(--node-w,132px),22vw);min-height:44px;border-radius:24px;background:rgba(12,20,38,.78);border:1px solid rgba(200,182,255,.30);color:#E8E4F5;font:500 clamp(11px,2.8vw,15px) var(--font-sans);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;text-align:center;padding:5px 7px;line-height:1.35}
.cycle-node[aria-pressed=true]{border-color:var(--gold);color:var(--text-primary);background:rgba(38,32,24,.82);box-shadow:0 0 0 6px rgba(246,212,155,.16),0 0 30px rgba(246,212,155,.32)}
.cycle-card{border-radius:22px;background:var(--glass);border:1px solid var(--glass-border);border-top-color:rgba(200,182,255,.40);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(20px)}
.cycle-card [data-detail]{padding:clamp(20px,2.6vw,32px)}
.cycle-card .label{color:var(--violet);font-family:var(--font-num);letter-spacing:.12em}
.cycle-card h3{font:600 clamp(22px,2.5vw,28px)/1.32 var(--font-serif);color:var(--text-primary)}
.cycle-card p{font:400 16px/1.75 var(--text-body);margin-top:10px}
.cycle-meta{display:grid;gap:8px;margin-top:16px;padding-top:14px;border-top:1px solid var(--hairline)}
.cycle-meta-row{display:grid;grid-template-columns:68px 1fr;gap:10px;align-items:baseline;font-size:14px;line-height:1.6}
.cycle-meta-row .mk{font:500 12px/1.4 var(--font-sans);letter-spacing:.08em;color:var(--violet);white-space:nowrap}
.cycle-meta-row span:last-child{color:var(--text-secondary);text-wrap:pretty}
.cycle-foot{display:flex;justify-content:flex-end;margin-top:10px}
.cycle-next{display:inline-flex;align-items:center;gap:6px;padding:6px 14px;border-radius:999px;border:1px solid rgba(200,182,255,.32);background:rgba(16,22,42,.55);color:var(--violet);font:500 13.5px var(--font-sans);letter-spacing:.08em;min-height:38px}
.cycle-next:hover{border-color:var(--gold);color:var(--gold-core)}
.insight{max-width:930px;margin-top:clamp(16px,3vh,28px);color:var(--text-secondary);font:400 15px/1.7 var(--font-sans);display:flex;align-items:center;flex-wrap:wrap;gap:12px}
.slide--breaches{padding-top:calc(var(--top) + clamp(10px,2vh,26px));padding-bottom:clamp(20px,3.5vh,42px)}
.slide--breaches .slide-sub{margin-bottom:14px}
.breach-visual{grid-template-columns:minmax(0,0.94fr) minmax(0,1.06fr);align-items:center;gap:clamp(14px,2.2vw,26px)}
.breach-map{position:relative;width:100%;max-width:520px;aspect-ratio:620/440;margin:0 auto}
.breach-svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.breach-svg--desktop{display:block}
.breach-svg--mobile{display:none}
.breach-svg path[data-edge]{fill:none;stroke:rgba(138,227,255,.24);stroke-width:1.2;transition:stroke .35s ease,stroke-width .35s ease}
.breach-svg path[data-edge].is-lit{stroke:#8AE3FF;stroke-width:2}
.breach-svg path[data-flow]{fill:none;stroke:rgba(246,212,155,.10);stroke-width:1;stroke-dasharray:4 7;transition:stroke .35s ease,stroke-width .35s ease}
.breach-svg path[data-flow].is-lit{stroke:rgba(246,212,155,.90);stroke-width:2;stroke-dasharray:none}
.breach-core{position:absolute;left:var(--core-x-d,50%);top:var(--core-y-d,50%);transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:4px;color:var(--gold);z-index:2;pointer-events:none}
.breach-core .core-star{width:34px;height:34px;filter:drop-shadow(0 0 12px rgba(246,212,155,.5))}
.breach-core .core-label{font:500 12.5px/1.3 var(--font-serif);letter-spacing:.12em;text-align:center;max-width:120px;background:rgba(7,17,30,.78);padding:2px 8px;border-radius:8px;white-space:nowrap}
.breach-node{position:absolute;left:var(--x-d,50%);top:var(--y-d,50%);transform:translate(-50%,-50%);width:max-content;max-width:min(196px,42vw);min-height:42px;border-radius:18px;background:rgba(10,24,38,.90);border:1px solid rgba(138,227,255,.26);color:var(--text-secondary);font:500 clamp(11px,2.6vw,13.5px)/1.35 var(--font-sans);display:flex;align-items:center;justify-content:center;gap:6px;padding:6px 12px;text-align:center;backdrop-filter:blur(8px);z-index:3}
.breach-node .btxt{text-wrap:balance;word-break:keep-all;overflow-wrap:anywhere}
.breach-node[aria-pressed=true]{border-color:var(--gold);color:var(--text-primary);background:rgba(36,34,26,.94);box-shadow:0 0 0 5px rgba(246,212,155,.14),0 0 24px rgba(246,212,155,.28)}
.breach-node .bdot{width:6px;height:6px;border-radius:50%;background:var(--cyan-glow);flex:0 0 auto;box-shadow:0 0 10px rgba(138,227,255,.7)}
.breach-node[aria-pressed=true] .bdot{background:var(--gold);box-shadow:0 0 12px rgba(246,212,155,.8)}
.breach-panel{border-radius:22px;background:var(--glass);border:1px solid var(--glass-border);border-top-color:rgba(138,227,255,.36);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(20px)}
.breach-panel [data-detail]{padding:clamp(14px,1.6vw,18px)}
.breach-panel .eyebrow{margin-bottom:4px}
.breach-panel h3{font:600 clamp(19px,1.9vw,22px)/1.28 var(--font-serif);color:var(--text-primary);margin-bottom:4px}
.breach-panel .split{gap:24px}
.breach-panel .pair h4{font-size:12px;margin-bottom:4px}
.breach-panel .pair p{font-size:13px;line-height:1.52;text-wrap:pretty}
.trace-chain{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0 10px}
.trace-step{padding:8px 10px;border:1px solid var(--hairline);border-radius:10px;background:rgba(255,255,255,.03)}
.trace-step .trace-k{display:block;font:500 11px/1.3 var(--font-sans);letter-spacing:.12em;color:var(--accent);margin-bottom:4px}
.trace-step p{font:400 12.5px/1.48 var(--text-body);text-wrap:pretty}
.trace-links{list-style:none;padding:0;margin:0;display:grid;gap:7px}
.trace-links li{display:grid;grid-template-columns:auto 1fr;gap:7px;align-items:start;font:400 12.5px/1.46 var(--text-body);text-wrap:pretty}
.trace-ref{display:inline-flex;align-items:center;justify-content:center;min-width:26px;padding:1px 6px;border-radius:6px;background:rgba(138,227,255,.12);border:1px solid rgba(138,227,255,.28);color:var(--cyan-glow);font:600 10.5px/1.35 var(--font-num);letter-spacing:.04em;margin-top:1px}
.trace-question{margin-top:8px;padding:7px 10px;border-left:2px solid var(--cyan-glow);border-radius:0 8px 8px 0;background:rgba(138,227,255,.06);font:400 12px/1.48 var(--text-secondary);text-wrap:pretty}
@media(max-width:800px){.trace-chain{grid-template-columns:1fr}}
.quote-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
.quote-grid .quote-card{grid-column:span 2}
.quote-grid .quote-card:nth-child(4):nth-last-child(2),.quote-grid .quote-card:nth-child(5):last-child{grid-column:span 3}
@media(max-width:960px){.quote-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.quote-grid .quote-card,.quote-grid .quote-card:nth-child(4):nth-last-child(2),.quote-grid .quote-card:nth-child(5):last-child{grid-column:span 1}}
@media(max-width:640px){.quote-grid{grid-template-columns:1fr}}
.quote-card{border-radius:18px;padding:15px 18px;background:var(--glass);border:1px solid var(--glass-border);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(18px);display:flex;flex-direction:column;gap:8px}
.quote-tag{display:inline-flex;align-items:center;min-height:22px;padding:2px 9px;border-radius:999px;border:1px solid rgba(246,212,155,.35);color:var(--gold);font:500 11px/1.2 var(--font-sans);letter-spacing:.08em;background:rgba(246,212,155,.06)}
.quote-text{font:500 clamp(15px,1.45vw,18px)/1.44 var(--font-serif);color:var(--text-primary);border-left:2px solid rgba(246,212,155,.6);padding-left:10px;text-wrap:balance}
.quote-row,.quote-note{display:grid;grid-template-columns:auto 1fr;gap:8px;align-items:start;font-size:12.5px;line-height:1.48}
.quote-row span,.quote-note span{color:var(--accent);font:500 11px/1.35 var(--font-sans);letter-spacing:.1em;white-space:nowrap}
.quote-row p{color:var(--text-secondary)}
.quote-note{padding:6px 9px;border-radius:9px;background:rgba(138,227,255,.06);border:1px solid rgba(138,227,255,.18)}
.quote-note p{color:var(--text-body)}
.mirror-tabs{display:none;gap:10px;margin-bottom:16px}
.mirror-grid{display:grid;grid-template-columns:1fr 1px 1fr;gap:0;align-items:start}
.ready .mirror-grid [data-detail]{display:block}
.mirror-grid [data-detail]{padding:clamp(20px,3vw,34px);border-radius:22px;background:var(--glass);border:1px solid var(--glass-border);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(18px)}
.mirror-axis{align-self:stretch;background:linear-gradient(180deg,transparent,rgba(246,212,155,.35),rgba(138,227,255,.35),transparent);margin:18px 0;border-radius:99px}
.mirror-side h3{font:600 clamp(22px,2.5vw,28px)/1.35 var(--font-serif);color:var(--text-primary);margin-bottom:14px}
.mirror-side ul,.mirror-unknown ul{padding-left:20px;display:grid;gap:8px}
.mirror-side li{color:var(--text-body);font-size:15px;line-height:1.7;text-wrap:pretty}
.mirror-unknown{margin-top:18px;padding:14px;border-radius:14px;background:rgba(138,227,255,.055);border:1px solid rgba(138,227,255,.18)}
.mirror-unknown .eyebrow{font-size:12px;margin-bottom:8px}
.path-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:18px;align-items:stretch}
.path-card{--path-accent:var(--gold-warm);border-radius:18px;padding:18px 20px;background:var(--glass);border:1px solid var(--glass-border);border-top:2px solid var(--path-accent);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(18px);display:flex;flex-direction:column;gap:10px}
.verdict--top{margin:0 0 14px;padding:13px 18px;border-left:3px solid var(--gold)}
.verdict--top p{font-size:14px;line-height:1.65;text-wrap:pretty}
.path-card.path-b{--path-accent:var(--teal)}
.path-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.path-badge{display:inline-flex;align-items:center;min-height:28px;padding:3px 10px;border-radius:999px;border:1px solid color-mix(in srgb,var(--path-accent) 60%,transparent);color:var(--path-accent);font:600 12px/1.3 var(--font-num);letter-spacing:.1em;background:rgba(255,255,255,.03)}
.path-card h3{font:600 clamp(21px,2.4vw,27px)/1.35 var(--font-serif);color:var(--text-primary)}
.path-summary{color:var(--text-secondary);font-size:15px;line-height:1.7}
.path-points{padding:0;margin:0;list-style:none;display:grid;gap:10px}
.path-points li{position:relative;padding-left:22px;color:var(--text-body);font-size:14.5px;line-height:1.68;text-wrap:pretty}
.path-a .path-points li:before{content:"";position:absolute;left:0;top:.72em;width:9px;height:2px;border-radius:2px;background:#FFB4A8;box-shadow:0 0 10px rgba(255,180,168,.55)}
.path-b .path-points{counter-reset:pathstep}
.path-b .path-points li{counter-increment:pathstep;padding-left:30px}
.path-b .path-points li:before{content:counter(pathstep);position:absolute;left:0;top:1px;width:21px;height:21px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:1px solid rgba(134,232,216,.5);color:var(--teal);font:600 11px/1 var(--font-num);background:rgba(134,232,216,.08)}
.path-note{margin-top:auto;padding-top:6px;color:var(--text-muted);font-size:13.5px;line-height:1.66;text-wrap:pretty}
.verdict{margin-top:18px;padding:18px 20px;border-radius:18px;border:1px solid rgba(246,212,155,.38);background:linear-gradient(100deg,rgba(24,33,42,.95),rgba(10,30,44,.96));box-shadow:var(--glass-hi),0 18px 46px rgba(2,8,16,.44);backdrop-filter:blur(22px) saturate(125%)}
.verdict .verdict-k{display:block;font:500 12px/1.4 var(--font-sans);letter-spacing:.16em;color:var(--gold);margin-bottom:6px}
.verdict p{font:400 16px/1.75 var(--text-body);text-wrap:pretty}
.script-tabs{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding:0 0 4px;margin-bottom:16px}
.script-tabs::-webkit-scrollbar{display:none}
.script-tabs button{white-space:nowrap;flex:0 0 auto}
.script-tabs button[aria-selected=true]{border-color:var(--gold);color:var(--gold-core);background:rgba(246,212,155,.08)}
.script-panel{border-radius:22px;background:var(--glass);border:1px solid var(--glass-border);border-top-color:rgba(134,232,216,.34);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(18px);padding:clamp(18px,2.8vw,28px)}
.script-detail{display:none}
.script-detail.is-active{display:block;animation:arrive .3s var(--ease)}
.river-swipe-hint{display:none;text-align:right;font:500 11.5px/1.3 var(--font-sans);letter-spacing:.12em;color:var(--text-muted);margin:4px 4px 0;opacity:.82;transition:opacity .28s var(--ease)}
.river-swipe-hint.is-shown{display:block}
.river-swipe-hint.is-faded{opacity:0}
.river-shell.has-scroll-left:before{display:none}
.script-pair{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.script-side{border-radius:16px;padding:16px;min-width:0}
.script-side.old{background:rgba(160,170,180,.08);border:1px solid rgba(185,205,210,.18)}
.script-side.new{background:rgba(134,232,216,.085);border:1px solid rgba(134,232,216,.34);box-shadow:0 0 26px rgba(134,232,216,.08)}
.script-side .side-kicker{font:500 12px/1.4 var(--font-sans);letter-spacing:.14em;color:var(--text-muted);margin-bottom:8px}
.script-side.new .side-kicker{color:var(--teal)}
.script-side p{font:400 16px/1.75 var(--text-body)}
.script-side.old p{color:var(--text-secondary)}
.script-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px}
.copy-btn,.copy-handoff,.back-top,.read.primary{border:1px solid var(--hairline);border-radius:999px;padding:8px 15px;min-height:42px;background:rgba(12,30,44,.55);color:var(--text-secondary);font:500 13px/1.3 var(--font-sans);letter-spacing:.04em;display:inline-flex;align-items:center;justify-content:center;gap:6px}
.copy-btn{border-color:rgba(134,232,216,.42);color:var(--teal);background:rgba(134,232,216,.07)}
.copy-btn:active,.copy-handoff:active{transform:scale(.97)}
.read.primary{border-color:rgba(246,212,155,.55);color:var(--gold-core);background:rgba(246,212,155,.10);font-weight:600}
.back-top{color:var(--text-secondary)}
.copy-status{font:500 12px/1.4 var(--font-sans);color:var(--teal);min-height:18px}
.why{margin-top:14px;padding:14px 16px;border-radius:14px;background:rgba(255,255,255,.028);border:1px solid var(--hairline)}
.why h4{color:var(--teal);margin-bottom:6px}
.why p{font-size:15px;line-height:1.7;color:var(--text-secondary)}
.keepsake{position:relative;text-align:center;padding:24px 36px 22px;border:1px solid var(--glass-border);border-radius:28px;background:var(--glass);box-shadow:var(--glass-hi),var(--glass-shadow);backdrop-filter:blur(20px);overflow:hidden}
.keepsake-corners{position:absolute;inset:0;width:100%;height:100%;color:rgba(246,212,155,.28);pointer-events:none}
.closing-star{display:flex;justify-content:center;align-items:center;color:var(--gold);margin:0 auto 12px}
.closing-star .spark{width:52px;height:52px;filter:drop-shadow(0 0 18px rgba(246,212,155,.55))}
.anchor-block{max-width:860px;margin:0 auto 22px;position:relative;z-index:1}
.anchor-progress{display:flex;align-items:center;justify-content:center;gap:18px;flex-wrap:wrap;margin:6px auto 16px}
.ring-wrap{position:relative;width:72px;height:72px;flex:0 0 auto}
.ring-wrap svg{width:72px;height:72px;display:block;overflow:visible}
.ring-track{fill:none;stroke:rgba(207,224,227,.18);stroke-width:4}
.ring-arc{fill:none;stroke:url(#vrrAnchorGrad);stroke-width:4;stroke-linecap:round;stroke-dasharray:188.5;stroke-dashoffset:188.5;transform:rotate(-90deg);transform-origin:36px 36px;transition:stroke-dashoffset .35s var(--ease)}
.ring-tick{fill:rgba(207,224,227,.28);transition:fill .25s}
.ring-tick.lit{fill:var(--gold-core);filter:drop-shadow(0 0 5px rgba(255,213,138,.9))}
#doneCount{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:600 13px/1 var(--font-num);color:var(--gold-core);letter-spacing:.02em}
.anchor-meter{display:flex;flex-direction:column;gap:6px;min-width:180px;max-width:420px;text-align:left}
.anchor-meter progress{width:100%;height:8px;border-radius:99px;overflow:hidden;appearance:none;border:0;background:rgba(255,255,255,.08)}
.anchor-meter progress::-webkit-progress-bar{background:rgba(255,255,255,.08)}
.anchor-meter progress::-webkit-progress-value{background:linear-gradient(90deg,var(--gold-warm),var(--teal))}
.anchor-meter progress::-moz-progress-bar{background:linear-gradient(90deg,var(--gold-warm),var(--teal))}
.anchor-meter span{color:var(--text-secondary);font-size:13px;line-height:1.5}
.tasks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;max-width:860px;margin:0 auto;text-align:left}
.anchor-card{display:flex;align-items:flex-start;gap:10px;min-height:48px;padding:12px 14px;border-radius:14px;border:1px solid var(--hairline);background:rgba(255,255,255,.025);transition:border-color .25s,background-color .25s}
.anchor-card input[type=checkbox]{width:18px;height:18px;margin:3px 0 0;accent-color:var(--gold);flex:0 0 auto}
.anchor-index{font:600 11px/1.6 var(--font-num);color:var(--gold);letter-spacing:.06em;flex:0 0 auto}
.anchor-copy{display:flex;flex-direction:column;gap:3px;min-width:0}
.anchor-copy strong{font:500 14px/1.5 var(--font-sans);color:var(--text-primary)}
.anchor-copy span{font:400 13px/1.55 var(--font-sans);color:var(--text-secondary)}
.closing-quote{font:600 clamp(22px,2.6vw,34px)/1.36 var(--font-serif);color:var(--text-primary);max-width:820px;margin:8px auto 6px;position:relative;z-index:1}
.closing-quote em{font-style:normal;color:var(--gold)}
.follow{color:var(--text-secondary);font:400 14px/1.6 var(--font-sans);max-width:640px;margin:0 auto;position:relative;z-index:1}
.closing-questions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:10px;max-width:860px;margin:14px auto 0;position:relative;z-index:1;text-align:left}
.closing-questions p{padding:10px 14px;border-radius:12px;border:1px solid rgba(246,212,155,.16);background:rgba(255,255,255,.025);font:400 12.5px/1.55 var(--font-sans);color:var(--text-secondary);text-wrap:balance}
.ray{width:min(280px,60%);height:1px;margin:12px auto;background:linear-gradient(90deg,transparent,var(--gold),transparent);box-shadow:0 0 12px rgba(246,212,155,.45);position:relative;z-index:1}
.finish{display:flex;flex-wrap:wrap;justify-content:center;gap:14px;align-items:center;position:relative;z-index:1}
.finish .read{background:linear-gradient(135deg,var(--gold-warm),var(--gold-core));color:#14202B;font:600 15px var(--font-sans);padding:11px 24px;border-radius:999px;box-shadow:0 6px 24px rgba(245,166,91,.28);min-height:44px}
.finish .read:hover{filter:brightness(1.06);color:#0E1A24}
dialog#reader{width:min(920px,calc(100vw - 24px));height:min(88vh,860px);max-height:min(88vh,860px);margin:auto;padding:0;border:1px solid var(--glass-border);border-radius:24px;background:linear-gradient(180deg,#0D1D2B,#091521);color:var(--text-body);box-shadow:0 30px 90px rgba(0,0,0,.6);overflow:hidden}
dialog#reader::backdrop{background:rgba(3,10,18,.78);backdrop-filter:blur(6px)}
#reading{height:100%;overflow:auto;overscroll-behavior:contain;scroll-behavior:auto}
.paper{min-height:100%}
.tools{position:sticky;top:0;z-index:3;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 18px;background:rgba(9,21,33,.94);backdrop-filter:blur(14px);border-bottom:1px solid var(--hairline)}
.tools label{display:flex;align-items:center;gap:8px;font:500 13px/1.4 var(--font-sans);color:var(--text-secondary);letter-spacing:.06em;min-width:0}
#toc{max-width:min(62vw,520px);min-height:40px;border:1px solid var(--hairline);border-radius:10px;background:#0D2031;color:var(--text-primary);padding:6px 10px;font:500 13px var(--font-sans)}
#toc:disabled{color:var(--text-muted)}
#close{min-height:40px;padding:6px 12px;border:1px solid var(--hairline);border-radius:999px;color:var(--text-secondary);font-size:13px}
#report{padding:24px clamp(18px,4vw,42px) 40px}
#report p{color:var(--text-body);font:400 16px/1.82 var(--font-sans);margin:0 0 16px}
#report ul{margin:0 0 18px;padding-left:22px;display:grid;gap:8px}
#report li{color:var(--text-body);font:400 15px/1.72 var(--font-sans)}
#report blockquote{margin:0 0 18px;padding:14px 18px;border-left:3px solid var(--gold);border-radius:0 14px 14px 0;background:rgba(246,212,155,.065)}
#report blockquote p{margin:0 0 8px;color:var(--text-primary);font-family:var(--font-serif)}
#report blockquote p:last-child{margin-bottom:0}
.md-heading{color:var(--text-primary);font-family:var(--font-serif);scroll-margin-top:74px;margin:28px 0 12px}
.md-h1{font-size:clamp(26px,3.2vw,36px);line-height:1.35}
.md-h2{font-size:clamp(22px,2.8vw,30px);line-height:1.4}
.md-h3{font-size:clamp(18px,2.2vw,22px);line-height:1.45;color:var(--gold)}
.back{display:inline-flex;margin:0 0 28px clamp(18px,4vw,42px);color:var(--teal);font-size:14px}
html.reading,html.reading body{overflow:hidden}
@media(max-width:800px){
  #cover{display:block}
  .sub-desk-br{display:inline}
  .sub-dash-br{display:block;height:0}
  .cover-art{order:2;max-width:min(400px,100%);margin:14px auto -6px}
  .cover-stats{margin-top:30px}
  .visual,.breach-visual{grid-template-columns:1fr;gap:18px}
  .map{max-width:440px}
  .breach-map{aspect-ratio:360/300;max-width:460px}
  .breach-svg--desktop{display:none}
  .breach-svg--mobile{display:block}
  .breach-node{left:var(--x-m,50%);top:var(--y-m,50%);width:max-content;max-width:44vw;padding:5px 10px;font-size:clamp(10.5px,2.75vw,12.5px)}
  .breach-node:nth-of-type(1),.breach-node:nth-of-type(4){max-width:74vw}
  .breach-core{left:var(--core-x-m,50%);top:var(--core-y-m,48.667%)}
  .mirror-tabs{display:flex}
  .mirror-grid{grid-template-columns:1fr;gap:14px}
  .mirror-axis{display:none}
  .ready .mirror-grid [data-detail]{display:none}
  .ready .mirror-grid [data-detail].picked{display:block}
  .mirror-grid [data-detail]{border-radius:20px}
  .script-pair{grid-template-columns:1fr}
  .split{grid-template-columns:1fr;gap:16px}
  .split .pair+.pair:before{display:none}
  .river-fade{display:none!important}
  #here{font-size:12px;letter-spacing:.12em}
  .brand{font-size:15px}
  .top .read{font-size:12px}
}
@media(max-width:520px){
  .dots{display:none}
  .top{padding-left:12px;padding-right:12px}
  .cover-title{font-size:clamp(30px,9vw,42px)}
  .cover-sub{font-size:15px}
  .cover-stats .stat{flex-basis:88px;padding-left:12px}
  .cover-stats .stat+.stat:before{height:14px}
  .cover-stats strong{font-size:36px}
  .slide{padding-left:14px;padding-right:14px}
  .frame>h2{font-size:clamp(26px,8vw,36px)}
  .slide-sub{font-size:14px}
  .river-nav .step{padding:5px 10px;font-size:12px}
  .script-panel,.quote-card,.path-card,.keepsake{border-radius:20px}
  .anchor-progress{gap:12px}
  .anchor-meter{min-width:150px}
  .finish{gap:8px}
  .finish>*{width:100%;max-width:320px}
  dialog#reader{width:calc(100vw - 12px);height:calc(100svh - 12px);max-height:calc(100svh - 12px);border-radius:18px}
  .tools{padding:10px 12px}
  #toc{max-width:56vw}
}
@media(max-width:480px){
  .ledger-sheet{grid-template-columns:1fr;border-radius:18px}
  .ledger-spine{height:1px;width:100%}
  .ledger-side.her .side-head{padding-left:12px}
  .ledger-side.him .side-head{text-align:left;border-right:0;border-left:2px solid var(--teal);padding-right:0;padding-left:12px}
  .ledger-gap{grid-template-columns:1fr;gap:12px;border-radius:16px;border-left:4px solid var(--gold);padding:14px 16px}
  .tasks{grid-template-columns:1fr}
}
@media(max-width:360px){
  .breach-map{aspect-ratio:auto;max-width:100%;display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:stretch}
  .breach-svg,.breach-svg--mobile,.breach-svg--desktop{display:none!important}
  .breach-core{position:static;transform:none;grid-column:1/-1;flex-direction:row;justify-content:center;gap:6px;margin-bottom:2px}
  .breach-core .core-star{width:20px;height:20px}
  .breach-node{position:static;transform:none;width:100%!important;max-width:none!important;min-height:44px;padding:6px 8px;font-size:11.5px;border-radius:14px}
}
@media(max-height:460px){
  .dots{display:none}
  .slide{padding-top:calc(var(--top) + 10px);padding-bottom:20px}
  .frame>h2{font-size:clamp(25px,4vw,36px)}
  .map{max-width:330px}
  .breach-map{aspect-ratio:auto;max-width:360px;display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:stretch}
  .breach-svg,.breach-svg--mobile,.breach-svg--desktop{display:none!important}
  .breach-core{position:static;transform:none;grid-column:1/-1;flex-direction:row;justify-content:center;gap:6px;margin-bottom:2px}
  .breach-core .core-star{width:20px;height:20px}
  .breach-node{position:static;transform:none;width:100%!important;max-width:none!important;min-height:40px;padding:5px 8px;font-size:11.5px;border-radius:14px}
  .keepsake{padding-top:18px;padding-bottom:20px}
}
@media(prefers-reduced-motion:reduce){
  *,*::before,*::after{animation-duration:.001ms!important;animation-iteration-count:1!important;transition-duration:.001ms!important;scroll-behavior:auto!important}
  .cover-art .ripples{transform:none!important}
}
@media print{
  @page{size:A4;margin:14mm 15mm}
  :root,html,body{color-scheme:light!important;background:#fff!important;color:#1a222b!important;height:auto!important;overflow:visible!important;scroll-snap-type:none!important}
  .sky,.top,.dots,.skip,.river-nav,.river-fade,.river-shell,.river-swipe-hint,.mirror-tabs,.script-tabs,.copy-btn,.copy-status,.copy-handoff,.finish,.start,.read,.cycle-next,.cycle-foot,.back-top,.anchor-progress,dialog#reader{display:none!important}
  .slide{min-height:0!important;height:auto!important;padding:12pt 4pt!important;display:block!important;page-break-after:always;break-after:page;background:#fff!important;color:#1a222b!important}
  .slide:last-child{page-break-after:auto;break-after:auto}
  .frame{width:100%!important;max-width:none!important}
  .eyebrow,.frame>h2,.cover-title,.slide-sub,h3,h4,p,li,blockquote,.quote-text,.side-head,.txt,.anchor-copy strong,.anchor-copy span,.closing-quote,.follow,.cycle-meta-row span,.closing-questions p,.ledger-dim,.ledger-side p{color:#1a222b!important;text-shadow:none!important}
  .eyebrow,.trace-k,.mk,.side-kicker,.quote-row span,.quote-note span,.ledger-gap .tag,.anchor-index{color:#4a5a6a!important}
  .cover-title em,.cover-stats strong,.score-pill,.verdict-k,.trace-ref,.path-badge,.quote-tag{color:#7d4f12!important;border-color:#d2c0a3!important;background:#faf6ef!important}
  .details,.timeline-card,.ledger-panel,.ledger-sheet,.ledger-side,.ledger-side.her,.ledger-side.him,.ledger-gap,.cycle-card,.breach-panel,.quote-card,.quote-note,.path-card,.script-panel,.script-side,.script-side.old,.script-side.new,.keepsake,.verdict,.pair,.anchor-card,.mirror-side,.mirror-unknown,.mirror-grid [data-detail],.empty-card,.trace-step,.trace-question,.why,.closing-questions p,.safety-banner,.safety-guide-panel,.safety-guide-card{background:#fafbfc!important;border-color:#cfd8e3!important;box-shadow:none!important;backdrop-filter:none!important;color:#1a222b!important}
  .safety-banner--high,.safety-guide-intro{border-color:#c99a64!important;border-left:4px solid #b57b3b!important;background:#fbf7f1!important;color:#1a222b!important}
  .safety-banner .safety-ico,.safety-banner strong{color:#2e6e67!important}
  .safety-banner--high .safety-ico,.safety-banner--high strong,.safety-guide-card .sg-num{color:#7d4f12!important}
  .safety-guide-grid{display:block!important}
  .safety-guide-card{margin-bottom:8pt!important;page-break-inside:avoid;break-inside:avoid}
  .ledger-sheet{border:1px solid #cfd8e3!important;border-radius:10px!important}
  .ledger-spine{background:#cfd8e3!important;height:1px!important;width:100%!important}
  .ledger-side.her .side-head{color:#7d4f12!important;border-left-color:#c69b57!important}
  .ledger-side.him .side-head{color:#2e6e67!important;text-align:left!important;border-right:0!important;border-left:3px solid #59a89d!important;padding-right:0!important;padding-left:14px!important}
  .ledger-gap{border:1px solid #d9cbb2!important;border-left:4px solid #c69b57!important;background:#faf6ef!important}
  .path-a .path-points li:before{background:#a35b52!important;box-shadow:none!important}
  .path-b .path-points li:before{color:#2e6e67!important;border-color:#8cb8b2!important;background:#f0f7f6!important}
  .anchor-card input[type=checkbox]{appearance:none!important;-webkit-appearance:none!important;width:14px!important;height:14px!important;border:1.5px solid #8a97a6!important;border-radius:3px!important;background:#fff!important}
  .ready [data-detail],.ready .mirror-grid [data-detail],.script-detail{display:block!important;opacity:1!important;margin-bottom:8pt;page-break-inside:avoid;break-inside:avoid}
  .cover-art,.map,.breach-map,.keepsake-corners,.closing-star,.ray{display:none!important}
  #cover,.visual,.breach-visual,.ledger-sheet,.script-pair,.path-grid,.quote-grid,.mirror-grid,.tasks,.closing-questions{display:block!important}
  .coverCopy{padding-right:0!important}
  .cover-stats{display:flex!important;gap:18pt}
  .quote-card{padding:9pt 11pt!important;gap:5pt!important;margin-bottom:7pt!important;page-break-inside:avoid;break-inside:avoid}
  .timeline-card [data-detail]{padding:10pt 12pt!important}
  .path-card,.anchor-card,.script-detail,.trace-step,.ledger-sheet,.ledger-gap,.mirror-grid [data-detail]{margin-bottom:9pt;page-break-inside:avoid;break-inside:avoid}
  .trace-chain{grid-template-columns:1fr 1fr!important}
  .river-wrap{overflow:visible!important;-webkit-mask-image:none!important;mask-image:none!important}
}
`;

const CLIENT_JS = String.raw`
(() => {
  'use strict';
  const one = (selector, root) => (root || document).querySelector(selector);
  const all = (selector, root) => Array.from((root || document).querySelectorAll(selector));
  const page = document.documentElement;
  const slides = all('section.slide');
  const dots = all('.dots a');
  const topBar = one('.top');
  const reader = one('#reader');
  const reading = one('#reading');
  const layers = all('.sky .layer');
  const hues = [213, 175, 37, 268, 215, 193, 166, 199, 210, 190];
  const STORAGE_KEY = __STORAGE_KEY__;
  const motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  if (!reader || typeof reader.showModal !== 'function') return;

  let active = -1;
  function update() {
    if (!slides.length) return;
    const topH = topBar ? topBar.offsetHeight : 0;
    const line = topH + (window.innerHeight - topH) * 0.4;
    const n = slides.reduce((idx, slide, i) => slide.getBoundingClientRect().top <= line ? i : idx, 0);
    if (active !== n) {
      active = n;
      dots.forEach((a, i) => {
        if (i === n) a.setAttribute('aria-current', 'step');
        else a.removeAttribute('aria-current');
      });
      const here = one('#here');
      if (here) here.textContent = String(n + 1).padStart(2, '0') + ' / ' + String(slides.length).padStart(2, '0');
      page.style.setProperty('--bg', String(hues[n % hues.length]));
      if (layers.length) {
        const layerIndex = n % layers.length;
        layers.forEach((el, i) => el.classList.toggle('is-on', i === layerIndex));
      }
    }
  }
  let frame = 0;
  function queuedUpdate() {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    }
  }
  window.addEventListener('scroll', queuedUpdate, { passive: true });
  function go(n, instant) {
    if (!Number.isInteger(n) || n < 0 || n >= slides.length) return;
    const now = instant || motion.matches;
    slides[n].scrollIntoView({ block: 'start', behavior: now ? 'auto' : 'smooth' });
    if (now) update();
    else queuedUpdate();
  }
  for (const link of all('a[href^="#slide="]')) {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const target = Number(link.hash.slice(7));
      go(target, true);
      try { history.replaceState(null, '', link.hash); } catch (err) {}
    });
  }
  document.addEventListener('keydown', event => {
    if (reader.open || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (target && target.closest && target.closest('select,textarea,[contenteditable]')) return;
    const step = { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 }[event.key];
    if (!step) return;
    update();
    event.preventDefault();
    go(active + step, true);
  });

  const controllers = {};
  for (const root of all('#timeline,#ledger,#cycle,#breaches,#mirrors')) {
    const buttons = all('[data-pick]', root);
    const details = all('[data-detail]', root);
    if (!buttons.length || details.length !== buttons.length) continue;
    function choose(i) {
      buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(i === j)));
      if (root.id === 'mirrors') {
        const wide = window.innerWidth > 800;
        details.forEach((panel, j) => panel.classList.toggle('picked', wide || i === j));
      } else {
        details.forEach((panel, j) => panel.classList.toggle('picked', i === j));
      }
      if (root.id === 'timeline') {
        const rail = one('.rail-scroll', root);
        const current = buttons[i];
        if (rail && current) {
          const x = current.style.getPropertyValue('--x');
          if (x) rail.style.setProperty('--active-x', x);
          rail.style.setProperty('--lift', i % 2 ? '-6px' : '0px');
        }
        all('[data-safety-dot]', root).forEach((dot, j) => {
          dot.classList.toggle('is-active', i === j);
          dot.setAttribute('r', i === j ? '4.2' : '3.2');
        });
        const wrap = one('.river-wrap', root);
        if (wrap && wrap.scrollWidth > wrap.clientWidth && current) {
          const left = current.offsetLeft - wrap.clientWidth / 2 + current.offsetWidth / 2;
          wrap.scrollLeft = Math.max(0, Math.min(wrap.scrollWidth - wrap.clientWidth, left));
        }
      }
      if (root.id === 'breaches') {
        const scope = window.innerWidth <= 800 ? 'M' : 'D';
        const key = scope + '-' + i;
        all('[data-edge]', root).forEach(path => path.classList.toggle('is-lit', path.getAttribute('data-edge') === key));
        all('[data-flow]', root).forEach(path => path.classList.toggle('is-lit', path.getAttribute('data-flow') === key));
      }
    }
    choose(0);
    controllers[root.id] = choose;
    buttons.forEach((button, i) => button.addEventListener('click', () => choose(i)));
  }
  window.addEventListener('resize', () => {
    queuedUpdate();
    for (const id of ['timeline', 'breaches', 'mirrors']) {
      const root = one('#' + id);
      const controller = controllers[id];
      if (!root || !controller) continue;
      const buttons = all('[data-pick]', root);
      const current = buttons.findIndex(button => button.getAttribute('aria-pressed') === 'true');
      controller(current < 0 ? 0 : current);
    }
  });

  const timeline = one('#timeline');
  if (timeline && controllers.timeline) {
    timeline.addEventListener('keydown', event => {
      if (reader.open || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const target = event.target && event.target.closest ? event.target.closest('[data-pick]') : null;
      if (!target || !timeline.contains(target)) return;
      const buttons = all('[data-pick]', timeline);
      const current = buttons.findIndex(button => button.getAttribute('aria-pressed') === 'true');
      const next = Math.min(buttons.length - 1, Math.max(0, current + step));
      event.preventDefault();
      controllers.timeline(next);
      buttons[next].focus({ preventScroll: true });
    });
  }
  for (const button of all('[data-step]')) {
    button.addEventListener('click', () => {
      const slide = button.closest('section.slide');
      const root = slide ? slide.querySelector('#timeline,#cycle') : null;
      if (!root || !controllers[root.id]) return;
      const buttons = all('[data-pick]', root);
      const current = buttons.findIndex(item => item.getAttribute('aria-pressed') === 'true');
      const amount = Number(button.dataset.step);
      const next = root.id === 'cycle'
        ? (current + amount + buttons.length) % buttons.length
        : Math.min(buttons.length - 1, Math.max(0, current + amount));
      controllers[root.id](next);
    });
  }

  const riverWrap = one('.river-wrap');
  const riverShell = one('.river-shell');
  const riverHint = one('.river-swipe-hint');
  function syncRiverOverflow() {
    if (!riverWrap || !riverShell) return;
    const canScroll = riverWrap.scrollWidth > riverWrap.clientWidth + 12;
    if (riverHint) riverHint.classList.toggle('is-shown', canScroll);
    if (!canScroll) {
      riverShell.classList.remove('has-scroll-left', 'has-scroll-right');
      if (riverHint) riverHint.classList.remove('is-faded');
      return;
    }
    const sl = riverWrap.scrollLeft;
    const atEnd = sl + riverWrap.clientWidth >= riverWrap.scrollWidth - 8;
    riverShell.classList.toggle('has-scroll-left', sl > 10);
    riverShell.classList.toggle('has-scroll-right', !atEnd);
    if (riverHint) riverHint.classList.toggle('is-faded', atEnd);
  }
  if (riverWrap) {
    riverWrap.addEventListener('scroll', syncRiverOverflow, { passive: true });
    window.addEventListener('resize', syncRiverOverflow);
    requestAnimationFrame(syncRiverOverflow);
  }

  const anchorRoot = one('#anchors');
  const checks = anchorRoot ? all('input[type="checkbox"]', anchorRoot) : [];
  const totalChecks = checks.length;
  const countOut = one('#doneCount');
  const progress = anchorRoot ? one('progress', anchorRoot) : null;
  const ringArc = anchorRoot ? one('.ring-arc', anchorRoot) : null;
  const ticks = anchorRoot ? all('[data-tick]', anchorRoot) : [];
  const anchorMeterTextEl = anchorRoot ? one('.anchor-meter span', anchorRoot) : null;
  const anchorBaseText = anchorMeterTextEl ? anchorMeterTextEl.textContent : '';
  function countAnchors(save) {
    if (!anchorRoot || !totalChecks) return;
    const done = checks.filter(check => check.checked).length;
    if (countOut) countOut.textContent = String(done) + ' / ' + String(totalChecks);
    if (progress) progress.value = done;
    anchorRoot.style.setProperty('--ratio', String(done / totalChecks));
    if (ringArc) {
      const circumference = 2 * Math.PI * 30;
      ringArc.style.strokeDashoffset = String(circumference * (1 - done / totalChecks));
    }
    ticks.forEach((tick, i) => tick.classList.toggle('lit', i < done));
    if (anchorMeterTextEl) {
      if (done === 0) anchorMeterTextEl.textContent = anchorBaseText;
      else if (done === totalChecks) anchorMeterTextEl.textContent = '这 ' + totalChecks + ' 件事都在你手里了。';
      else anchorMeterTextEl.textContent = '已记下 ' + done + ' 项，先稳稳带回这一步。';
    }
    if (save) {
      try {
        localStorage.setItem(STORAGE_KEY, checks.map(check => check.checked ? '1' : '0').join(''));
      } catch (err) {}
    }
  }
  if (totalChecks) {
    try {
      const bits = localStorage.getItem(STORAGE_KEY);
      if (bits && bits.length === totalChecks && /^[01]+$/.test(bits)) {
        checks.forEach((check, i) => { check.checked = bits.charAt(i) === '1'; });
      }
    } catch (err) {}
    checks.forEach(check => check.addEventListener('change', () => countAnchors(true)));
    countAnchors(false);
  }

  const scriptRoot = one('#scripts');
  if (scriptRoot) {
    const tabs = all('[data-script-pick]', scriptRoot);
    const panels = all('[data-script-detail]', scriptRoot);
    function openScript(i) {
      tabs.forEach((tab, j) => tab.setAttribute('aria-selected', String(i === j)));
      panels.forEach((panel, j) => panel.classList.toggle('is-active', i === j));
    }
    if (tabs.length) {
      openScript(0);
      tabs.forEach((tab, i) => {
        tab.addEventListener('click', () => openScript(i));
        tab.addEventListener('keydown', event => {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          let next = -1;
          if (event.key === 'ArrowRight') next = (i + 1) % tabs.length;
          else if (event.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = tabs.length - 1;
          if (next < 0) return;
          event.preventDefault();
          openScript(next);
          tabs[next].focus({ preventScroll: true });
        });
      });
    }
  }

  function fallbackCopy(text, done) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-9999px';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    document.body.removeChild(area);
    if (done) done(ok);
  }
  function copyText(text, status) {
    const finish = ok => {
      if (!status) return;
      status.textContent = ok ? '已复制' : '复制未完成，请手动选择文字';
      setTimeout(() => { status.textContent = ''; }, 1800);
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(() => finish(true)).catch(() => fallbackCopy(text, finish));
    } else {
      fallbackCopy(text, finish);
    }
  }
  for (const button of all('[data-copy-script]')) {
    button.addEventListener('click', () => {
      const side = button.closest('.script-side');
      const textEl = side ? one('.script-new-text', side) : null;
      const status = side ? one('.copy-status', side) : null;
      if (!textEl) return;
      copyText(textEl.textContent.trim(), status);
    });
  }
  const handoffButton = one('#copyHandoff');
  if (handoffButton) {
    handoffButton.addEventListener('click', () => {
      const handoffEl = one('#handoffText');
      const status = one('#handoffStatus');
      if (!handoffEl) return;
      copyText(handoffEl.textContent.trim(), status);
    });
  }

  let source = null;
  const toc = one('#toc');
  const heads = all('#report [data-toc-index]');
  const closeButton = one('#close');
  function part(index) {
    if (!heads.length || !toc || !reading) return;
    const n = Math.max(0, Math.min(heads.length - 1, Number(index) || 0));
    toc.selectedIndex = n;
    const tools = one('.tools', reading);
    const toolHeight = tools ? tools.offsetHeight : 0;
    const top = heads[n].getBoundingClientRect().top - reading.getBoundingClientRect().top + reading.scrollTop - toolHeight - 16;
    reading.scrollTop = n === 0 ? 0 : top;
  }
  if (toc) toc.addEventListener('change', () => part(toc.selectedIndex));
  if (reading) {
    reading.addEventListener('scroll', () => {
      if (!reader.open || !heads.length || !toc) return;
      const tools = one('.tools', reading);
      const pos = (tools ? tools.getBoundingClientRect().bottom : reading.getBoundingClientRect().top) + 24;
      let idx = 0;
      heads.forEach((head, i) => { if (head.getBoundingClientRect().top <= pos) idx = i; });
      toc.selectedIndex = idx;
    }, { passive: true });
  }
  for (const trigger of all('[data-read]')) {
    trigger.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      source = trigger;
      page.classList.add('reading');
      reader.showModal();
      if (closeButton) closeButton.focus({ preventScroll: true });
      part(Number(trigger.dataset.read) || 0);
    });
  }
  if (closeButton) closeButton.addEventListener('click', () => reader.close());
  reader.addEventListener('click', event => {
    const rect = reader.getBoundingClientRect();
    if (event.target === reader && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)) {
      reader.close();
    }
  });
  reader.addEventListener('close', () => {
    page.classList.remove('reading');
    if (source && typeof source.focus === 'function') source.focus({ preventScroll: true });
  });
  const backLink = one('#reader a.back');
  if (backLink) {
    backLink.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      reader.close();
      go(0, true);
      try { history.replaceState(null, '', '#slide=0'); } catch (err) {}
    });
  }

  function pauseSmil() {
    if (!motion.matches) return;
    all('svg').forEach(svg => {
      if (typeof svg.pauseAnimations === 'function') svg.pauseAnimations();
    });
  }
  pauseSmil();
  if (motion.addEventListener) motion.addEventListener('change', pauseSmil);

  page.classList.add('ready');
  update();
  const initial = /^#slide=(\d+)$/.exec(location.hash);
  if (initial) go(Number(initial[1]), true);
})();
`;

export function renderVisualReportHtml(storyDeck = {}, markdownReport = '', opts = {}) {
  const story = isObj(storyDeck) ? storyDeck : {};
  const options = isObj(opts) ? opts : {};
  const coverRaw = story.cover ?? null;
  const cover = isObj(coverRaw) ? coverRaw : {};
  const timelineRaw = story.timeline ?? null;
  const timeline = isObj(timelineRaw) ? timelineRaw : {};
  const ledgerRaw = story.ledger ?? null;
  const ledger = isObj(ledgerRaw) ? ledgerRaw : {};
  const cycleRaw = story.cycle ?? null;
  const cycle = isObj(cycleRaw) ? cycleRaw : {};
  const breachesRaw = story.breaches ?? null;
  const breaches = isObj(breachesRaw) ? breachesRaw : {};
  const mirrorsRaw = story.mirrors ?? null;
  const anchorsRaw = story.anchors ?? null;
  const anchors = isObj(anchorsRaw) ? anchorsRaw : {};
  const closingRaw = story.closing ?? null;
  const closing = isObj(closingRaw) ? closingRaw : {};
  const pathsRaw = story.paths ?? story.decisionPaths ?? null;
  const pathsMeta = isObj(pathsRaw) ? pathsRaw : {};
  const scriptsRaw = story.scripts ?? story.scriptCards ?? story.boundaryScripts ?? null;
  const scriptsMeta = isObj(scriptsRaw) ? scriptsRaw : {};
  const quoteRaw = story.quoteCards ?? story.quotes ?? story.quoteEvidence ?? null;
  const quoteMeta = isObj(quoteRaw) ? quoteRaw : {};

  const timelineItems = normalizeList(timelineRaw);
  const ledgerRows = normalizeList(ledgerRaw);
  const cycleNodes = normalizeList(cycleRaw);
  const breachItems = normalizeList(breachesRaw);
  const quoteItems = normalizeList(quoteRaw);
  const pathItems = pathList(pathsRaw);
  const scriptItems = normalizeList(scriptsRaw);
  const anchorItems = normalizeList(anchorsRaw);

  const mirrorLeftRaw = isObj(mirrorsRaw) ? (mirrorsRaw.left ?? mirrorsRaw.a ?? mirrorsRaw[0] ?? null) : (Array.isArray(mirrorsRaw) ? mirrorsRaw[0] : null);
  const mirrorRightRaw = isObj(mirrorsRaw) ? (mirrorsRaw.right ?? mirrorsRaw.b ?? mirrorsRaw[1] ?? null) : (Array.isArray(mirrorsRaw) ? mirrorsRaw[1] : null);
  const mirrorLeft = isObj(mirrorLeftRaw) ? mirrorLeftRaw : (mirrorLeftRaw ? { label: mirrorLeftRaw } : {});
  const mirrorRight = isObj(mirrorRightRaw) ? mirrorRightRaw : (mirrorRightRaw ? { label: mirrorRightRaw } : {});

  const brand = pickText([story.brand, cover.brand, options.brand], '关系回望');
  const title = pickText([story.title, options.title, cover.title, cover.headline], '一份离线视觉报告');
  const storageKey = pickText([options.storageKey, 'xzy:read:anchors'], 'xzy:read:anchors');

  const markdownText = typeof markdownReport === 'string' ? markdownReport : toText(markdownReport, '');
  const mdLines = markdownText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const tocEntries = [];
  const articleHtml = mdLines.length ? renderMarkdown(mdLines, tocEntries) : '<p class="empty-note">暂无附加文字报告。</p>';
  const partCount = tocEntries.length;
  const partFor = slideIndex => partCount ? clampNum(slideIndex, 0, partCount - 1) : 0;

  const rawRisk = String(pickText([story.riskLevel, options.riskLevel, cover.riskLevel], '')).trim().toLowerCase();
  const isHighRisk = rawRisk === 'high';
  const chapters = ['开篇', '时间河', '投入与缺口', '沉默闭环', '破口溯源', '原话切片', '两面镜子', '两条路', isHighRisk ? '安全优先' : '边界话术', '写给你'];

  const bookLink = (partIndex, label) => `<button type="button" class="read" data-read="${clampNum(safeNum(partIndex, 0), 0, Math.max(0, partCount - 1))}">${esc(label, '读完整报告')}<span aria-hidden="true"> ↗</span></button>`;
  const pick = (index, html, cls = '') => `<button type="button" data-pick="${index}" aria-pressed="${index === 0}"${cls ? ` class="${esc(cls)}"` : ''}>${html}</button>`;
  const detail = (index, html, cls = '') => `<div data-detail="${index}"${cls ? ` class="${esc(cls)}"` : ''}>${html}</div>`;
  const panel = (html, cls = '') => `<div class="details${cls ? ` ${esc(cls)}` : ''}" aria-live="polite">${html}</div>`;
  const pair = (label, value, fallback = '尚未记录') => `<div class="pair"><h4>${esc(label)}</h4><p>${esc(value, fallback)}</p></div>`;
  const menu = (label, buttons, cls = '') => `<div role="group" aria-label="${esc(label)}" class="choices${cls ? ` ${esc(cls)}` : ''}">${buttons}</div>`;
  const bul = (points, fallback = '尚未记录') => {
    const list = listOf(points);
    if (!list.length) return `<p>${esc(fallback)}</p>`;
    return `<ul>${list.map(point => `<li>${esc(point)}</li>`).join('')}</ul>`;
  };
  const slideHeader = (num, heading, subtitle, fallbackHeading) => {
    const sub = toText(subtitle, '');
    return `<div class="eyebrow"><span>${two(num + 1)}</span><i aria-hidden="true"></i><span>${esc(chapters[num], '章节')}</span></div><h2 id="h${num}">${esc(heading, fallbackHeading)}</h2>${sub ? `<p class="slide-sub">${esc(sub)}</p>` : ''}`;
  };
  const scene = (num, body, cls = '') => `<section class="slide${cls ? ` ${cls}` : ''}" data-index="${num}" id="slide=${num}" aria-labelledby="h${num}"><div class="frame">${body}</div></section>`;

  let seed = 93;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const skyDots = Array.from({ length: 34 }, () => {
    const x = Math.round(720 + rnd() * 740);
    const y = Math.round(36 + rnd() * 520);
    const r = (0.5 + 1.15 * rnd()).toFixed(1);
    const a = (0.14 + rnd() * 0.36).toFixed(2);
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="rgba(230,244,252,${a})"/>`;
  }).join('');
  const skyCrosses = [[836, 118], [1012, 244], [1194, 94], [1338, 322], [928, 432]].map(([x, y]) =>
    `<path d="M${x} ${y - 5}v10M${x - 5} ${y}h10" fill="none" stroke="rgba(246,212,155,.30)" stroke-width=".9"/>`
  ).join('');
  const sky = `<svg aria-hidden="true" viewBox="0 0 1500 900" preserveAspectRatio="xMidYMid slice">${skyDots}${skyCrosses}</svg>`;
  const moods = Array.from({ length: 8 }, (_, i) => `<i class="layer l${i}" aria-hidden="true"></i>`).join('');

  const coverRipples = Array.from({ length: 22 }, (_, i) => {
    const y = 460 + i * 6;
    const width = 6 + i * 2.36;
    const x = 320 + (rnd() - 0.5) * width * 0.55;
    const alpha = Math.max(0.04, 0.55 - i * 0.023).toFixed(3);
    return `<line x1="${(x - width / 2).toFixed(1)}" y1="${y}" x2="${(x + width / 2).toFixed(1)}" y2="${y}" stroke="#F6D49B" stroke-width="1.5" stroke-opacity="${alpha}"/>`;
  }).join('');

  const coverArt = `<svg class="cover-art" aria-hidden="true" viewBox="0 0 640 640">
<defs>
<radialGradient id="vrrMoonHalo"><stop stop-color="rgba(255,224,178,.34)"/><stop offset=".62" stop-color="rgba(255,224,178,0)"/></radialGradient>
<linearGradient id="vrrMoonFill" x2=".2" y2="1"><stop stop-color="#FFF9E8"/><stop offset="1" stop-color="#EBBE86"/></linearGradient>
<linearGradient id="vrrRidgeMid" x2="0" y2="1"><stop stop-color="rgba(126,224,208,.28)"/><stop offset="1" stop-color="rgba(9,28,40,.95)"/></linearGradient>
<linearGradient id="vrrWaterFill" x2="0" y2="1"><stop stop-color="rgba(134,232,216,.18)"/><stop offset="1" stop-color="rgba(7,22,34,0)"/></linearGradient>
<radialGradient id="vrrMist"><stop stop-color="rgba(134,232,216,.16)"/><stop offset="1" stop-color="rgba(134,232,216,0)"/></radialGradient>
<linearGradient id="vrrHorizonFade"><stop stop-color="white" stop-opacity="0"/><stop offset=".22" stop-color="white"/><stop offset=".78" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></linearGradient>
<mask id="vrrHorizonMask"><rect width="640" height="640" fill="url(#vrrHorizonFade)"/></mask>
<filter id="vrrCoverSoft"><feGaussianBlur stdDeviation="26"/></filter>
<filter id="vrrCoverDotGlow"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<circle cx="320" cy="300" r="260" fill="url(#vrrMoonHalo)" filter="url(#vrrCoverSoft)"/>
<g fill="none"><circle cx="320" cy="300" r="170" stroke="rgba(134,232,216,.18)" stroke-width="1"/><circle cx="320" cy="300" r="219" stroke-dasharray="1 7" stroke="rgba(246,212,155,.32)" stroke-width="1"/></g>
<path d="M118 430 Q320 78 548 222" fill="none" stroke="rgba(246,212,155,.65)" stroke-width="1.4"/>
<path id="vrrCoverTealArc" d="M92 222 Q320 488 562 158" fill="none" stroke="rgba(134,232,216,.5)" stroke-width="1.2"/>
<circle cx="320" cy="300" r="92" fill="url(#vrrMoonFill)"/>
<g mask="url(#vrrHorizonMask)">
<path d="M0 344 Q96 286 174 338 T330 366 Q402 392 478 338 T640 304V452H0Z" fill="#0F2B3A" filter="url(#vrrCoverSoft)"/>
<path d="M0 392 Q106 358 196 412 T376 426 Q478 408 640 376V470H0Z" fill="url(#vrrRidgeMid)"/>
<path d="M0 414 Q90 378 170 404 T320 392 T470 402 T640 382V474H0Z" fill="#0B2332"/>
<path d="M0 414 Q90 378 170 404 T320 392 T470 402 T640 382" fill="none" stroke="rgba(255,232,196,.45)" stroke-width="1"/>
<rect x="0" y="448" width="640" height="192" fill="url(#vrrWaterFill)"/>
<line x1="0" y1="448" x2="640" y2="448" stroke="rgba(255,226,180,.32)" stroke-width="1"/>
<ellipse cx="320" cy="452" rx="240" ry="26" fill="url(#vrrMist)" filter="url(#vrrCoverSoft)"/>
</g>
<g class="ripples">${coverRipples}</g>
<circle cx="118" cy="430" r="2" fill="#F6D49B"/><path d="M548 216v12M542 222h12" fill="none" stroke="#F6D49B" stroke-width="1"/>
<circle cx="92" cy="222" r="2" fill="#86E8D8"/><path d="M562 152v12M556 158h12" fill="none" stroke="#86E8D8" stroke-width="1"/>
<circle id="vrrCoverFlow" r="3" fill="#86E8D8" filter="url(#vrrCoverDotGlow)"><animateMotion dur="18s" repeatCount="indefinite"><mpath href="#vrrCoverTealArc"/></animateMotion></circle>
</svg>`;

  const coverStatsList = normalizeList(cover.stats ?? cover.metrics ?? story.stats);
  const fallbackStats = [
    { label: '时间节点', value: timelineItems.length || '—', unit: '个' },
    { label: '记录破口', value: breachItems.length || '—', unit: '处' },
    { label: '当下锚点', value: anchorItems.length || '—', unit: '项' }
  ];
  const coverStats = (coverStatsList.length ? coverStatsList : fallbackStats).map(item => {
    if (!isObj(item)) return `<div class="stat"><span>记录</span><div class="metric"><strong>${esc(item, '—')}</strong><small>条</small></div></div>`;
    return `<div class="stat"><span>${esc(item.label, '数据')}</span><div class="metric"><strong>${esc(item.value, '—')}</strong><small>${esc(item.unit, '')}</small></div></div>`;
  }).join('');

  const coverHeadline = pickText([cover.headline, story.headline, cover.title, title], '把这段关系，轻轻摊开来看');
  const coverSubtitle = pickText([cover.subtitle, story.subtitle], '');
  const coverAnswer = pickText([cover.answer, cover.quote, story.directAnswer, story.softQuote], '');
  const rawMode = String(pickText([story.analysisMode, options.analysisMode, cover.analysisMode], '')).trim().toLowerCase().replace(/[\s-]+/g, '_');
  const modeEyebrow = ANALYSIS_MODE_LABELS[rawMode] || '';
  const coverKicker = pickText([cover.kicker, cover.eyebrow, modeEyebrow, story.brand], brand);

  const providedSafetyNotice = pickText([story.safetyNotice, options.safetyNotice, cover.safetyNotice, closing.safetyNotice], '');
  const safetyNoticeText = isHighRisk ? (providedSafetyNotice || DEFAULT_HIGH_RISK_SAFETY_NOTICE) : providedSafetyNotice;
  const hasSafetyBanner = Boolean(safetyNoticeText) && (isHighRisk || rawRisk === 'attention' || Boolean(providedSafetyNotice));
  const safetyTone = isHighRisk ? 'high' : 'attention';
  const safetyLabel = isHighRisk ? '安全提醒' : '温和提示';
  const renderSafetyBanner = extraCls => hasSafetyBanner
    ? `<aside class="safety-banner safety-banner--${safetyTone}${extraCls ? ` ${extraCls}` : ''}" role="note">${SHIELD_SVG}<div><strong>${safetyLabel}</strong><span>${esc(safetyNoticeText)}</span></div></aside>`
    : '';

  const coverSlide = scene(0, `<div id="cover">
<div class="coverCopy">
<div class="cover-eyebrow">${STAR_SVG}<span>${esc(coverKicker, '关系回望')}</span><i aria-hidden="true"></i><span>${esc(title)}</span></div>
${renderSafetyBanner('cover-safety')}
<h1 id="h0" class="cover-title">${formatHeadline(coverHeadline, '把这段关系，轻轻摊开来看')}</h1>
${coverSubtitle ? `<p class="cover-sub">${formatSubtitle(coverSubtitle)}</p>` : ''}
${coverAnswer ? `<p class="cover-answer">“${esc(coverAnswer)}”</p>` : ''}
<div class="cover-stats">${coverStats}</div>
</div>
${coverArt}
</div>
<a class="start" href="#slide=1">开始回望 <span aria-hidden="true">↓</span></a>`, 'slide--cover');

  const timelineScores = timelineItems.map((item, i) => {
    if (isObj(item)) {
      const direct = item.safetyScore ?? item.score ?? item.safety;
      if (direct != null && Number.isFinite(Number(direct))) return clampNum(Math.round(Number(direct)), 0, 100);
    }
    if (Array.isArray(timeline.safetyScores) && timeline.safetyScores[i] != null && Number.isFinite(Number(timeline.safetyScores[i]))) {
      return clampNum(Math.round(Number(timeline.safetyScores[i])), 0, 100);
    }
    const count = Math.max(1, timelineItems.length);
    const t = count === 1 ? 0.5 : i / (count - 1);
    return Math.round(56 + 16 * Math.sin(t * Math.PI * 1.5 - 0.4));
  });
  const timelineCount = timelineItems.length;
  const railWidth = Math.max(760, 144 + Math.max(0, timelineCount - 1) * 92);
  const timelineXs = timelineCount
    ? timelineItems.map((_, i) => timelineCount === 1 ? railWidth / 2 : 72 + i * ((railWidth - 144) / (timelineCount - 1)))
    : [];
  const timelineTitle = pickText([timeline.title, '情绪安全感与时间河'], '情绪安全感与时间河');
  const timelineSubtitle = pickText([timeline.subtitle, story.timelineSubtitle], '');
  const scaleNote = pickText([timeline.scaleNote, story.scaleNote, '仅反映叙述走势'], '仅反映叙述走势');

  let timelineSlide;
  if (!timelineItems.length) {
    timelineSlide = scene(1, `${slideHeader(1, timelineTitle, timelineSubtitle, '情绪安全感与时间河')}<div id="timeline"><div class="empty-card">时间河暂未收录。你可以先读完整文字，或从其他章节开始。</div></div>`, 'slide--timeline');
  } else {
    const safetyPts = timelineScores.map((score, i) => {
      const x = timelineXs[i];
      const y = 84 - (score / 100) * 64;
      return [x, y];
    });
    const safetyLinePath = safetyPts.map((point, i) => (i === 0 ? 'M' : 'L') + point[0].toFixed(1) + ' ' + point[1].toFixed(1)).join(' ');
    const safetyAreaPath = 'M' + safetyPts[0][0].toFixed(1) + ' 96 L' + safetyPts.map(point => point[0].toFixed(1) + ' ' + point[1].toFixed(1)).join(' L') + ' L' + safetyPts[safetyPts.length - 1][0].toFixed(1) + ' 96 Z';
    const safetyDots = safetyPts.map((point, i) => `<circle class="safety-dot${i === 0 ? ' is-active' : ''}" data-safety-dot="${i}" cx="${point[0].toFixed(1)}" cy="${point[1].toFixed(1)}" r="${i === 0 ? '4.2' : '3.2'}"/>`).join('');
    const safetySvg = `<svg class="safety-svg" aria-hidden="true" viewBox="0 0 ${railWidth} 100">
<defs>
<linearGradient id="vrrSafetyLine" x1="0" x2="1" y1="0" y2="0"><stop stop-color="#86E8D8"/><stop offset=".5" stop-color="#F6D49B"/><stop offset="1" stop-color="#8AE3FF"/></linearGradient>
<linearGradient id="vrrSafetyArea" x1="0" y1="0" x2="0" y2="1"><stop stop-color="rgba(134,232,216,.24)"/><stop offset="1" stop-color="rgba(134,232,216,0)"/></linearGradient>
<filter id="vrrSafetyGlow"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<line x1="24" y1="20" x2="${railWidth - 24}" y2="20" stroke="rgba(207,224,227,.12)" stroke-width="1"/>
<line x1="24" y1="52" x2="${railWidth - 24}" y2="52" stroke="rgba(207,224,227,.08)" stroke-width="1"/>
<line x1="24" y1="84" x2="${railWidth - 24}" y2="84" stroke="rgba(207,224,227,.12)" stroke-width="1"/>
<path d="${safetyAreaPath}" fill="url(#vrrSafetyArea)"/>
<path d="${safetyLinePath}" fill="none" stroke="url(#vrrSafetyLine)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" filter="url(#vrrSafetyGlow)"/>
${safetyDots}
</svg>`;
    const riverPath = `M40 92 C ${(railWidth * 0.18).toFixed(1)} 66, ${(railWidth * 0.28).toFixed(1)} 118, ${(railWidth * 0.42).toFixed(1)} 92 S ${(railWidth * 0.68).toFixed(1)} 66, ${(railWidth * 0.78).toFixed(1)} 92 S ${(railWidth * 0.92).toFixed(1)} 118, ${(railWidth - 40).toFixed(1)} 92`;
    const riverSvg = `<svg class="river-svg" aria-hidden="true" viewBox="0 0 ${railWidth} 180">
<defs><linearGradient id="vrrRiverGrad"><stop stop-color="#86E8D8"/><stop offset=".5" stop-color="#F6D49B"/><stop offset="1" stop-color="#86E8D8"/></linearGradient><filter id="vrrRiverBlur"><feGaussianBlur stdDeviation="10"/></filter><filter id="vrrRiverDotGlow"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
<path id="vrrRiverPath" d="${riverPath}" fill="none" stroke="url(#vrrRiverGrad)" stroke-width="2"/>
<use href="#vrrRiverPath" fill="none" stroke="url(#vrrRiverGrad)" stroke-width="14" stroke-opacity=".22" filter="url(#vrrRiverBlur)"/>
<circle id="vrrRiverFlow" r="4" fill="#F6D49B" filter="url(#vrrRiverDotGlow)"><animateMotion dur="14s" repeatCount="indefinite"><mpath href="#vrrRiverPath"/></animateMotion></circle>
</svg>`;
    const timelineButtons = timelineItems.map((item, i) => {
      const obj = isObj(item) ? item : { phase: item };
      const phase = pickText([obj.phase, obj.title, obj.name], '节点 ' + (i + 1));
      return `<button type="button" data-pick="${i}" aria-pressed="${i === 0}" style="--x:${timelineXs[i].toFixed(1)}px" title="${esc(phase)}"><span class="dot" aria-hidden="true"></span><span class="idx">${two(i + 1)}</span><span class="lbl">${esc(phase)}</span></button>`;
    }).join('');
    const safetyBand = (item, score) => {
      const explicit = isObj(item) ? pickText([item.band, item.safetyBand, item.stateLabel], '') : '';
      if (explicit) return explicit;
      if (score >= 60) return '尚算稳妥';
      if (score >= 45) return '摩擦初显';
      if (score >= 30) return '明显消耗';
      if (score >= 20) return '高度紧绷';
      return '接近枯竭';
    };
    const timelineDetails = timelineItems.map((item, i) => {
      const obj = isObj(item) ? item : { phase: item };
      const phase = pickText([obj.phase, obj.title, obj.name], '节点 ' + (i + 1));
      const fact = pickText([obj.fact, obj.event, obj.what, obj.detail], '尚未记录');
      const shift = pickText([obj.shift, obj.change, obj.after, obj.effect], '尚未记录');
      const band = safetyBand(obj, timelineScores[i]);
      return detail(i, `<div class="detail-head"><h3>${two(i + 1)}　${esc(phase)}</h3><span class="score-pill">${esc(band)}</span></div><div class="split">${pair('你记得的事', fact)}${pair('那之后的变化', shift)}</div>`, i === 0 ? 'picked' : '');
    }).join('');
    timelineSlide = scene(1, `${slideHeader(1, timelineTitle, timelineSubtitle, '情绪安全感与时间河')}
<div class="timeline-top"><div class="scale-note">${esc(scaleNote, '仅反映叙述走势')}</div><div class="river-nav" role="group" aria-label="时间节点翻页"><button type="button" class="step" data-step="-1">← 上一节点</button><button type="button" class="step" data-step="1">下一节点 →</button></div></div>
<div id="timeline">
<div class="river-shell"><div class="river-wrap"><div class="rail-scroll" style="--rail-w:${railWidth}px;--active-x:${timelineXs[0].toFixed(1)}px">${safetySvg}${riverSvg}<i class="river-plumb" aria-hidden="true"></i>${timelineButtons}</div></div><i class="river-fade" aria-hidden="true"></i></div>
<p class="river-swipe-hint" aria-hidden="true">左右滑动查看全部节点 →</p>
${panel(timelineDetails, 'timeline-card')}
</div>`, 'slide--timeline');
  }

  const ledgerTitle = pickText([ledger.title, '两个人的投入与缺口'], '两个人的投入与缺口');
  const ledgerSubtitle = pickText([ledger.subtitle], '');
  const ledgerHerLabel = pickText([ledger.herLabel, ledger.leftLabel, '你'], '你');
  const ledgerHimLabel = pickText([ledger.himLabel, ledger.rightLabel, '他'], '他');
  let ledgerSlide;
  if (!ledgerRows.length) {
    ledgerSlide = scene(2, `${slideHeader(2, ledgerTitle, ledgerSubtitle, '两个人的投入与缺口')}<div id="ledger"><div class="empty-card">投入账本暂未收录。</div></div>`, 'slide--ledger');
  } else {
    const ledgerTabs = menu(ledgerTitle, ledgerRows.map((row, i) => {
      const obj = isObj(row) ? row : { dim: row };
      return pick(i, esc(pickText([obj.dim, obj.title, obj.name], '维度 ' + (i + 1))));
    }).join(''), 'ledger-tabs');
    const ledgerDetails = ledgerRows.map((row, i) => {
      const obj = isObj(row) ? row : { dim: row };
      const dim = pickText([obj.dim, obj.title, obj.name], '维度 ' + (i + 1));
      const herLabel = pickText([obj.herLabel, ledgerHerLabel], ledgerHerLabel);
      const himLabel = pickText([obj.himLabel, ledgerHimLabel], ledgerHimLabel);
      const her = pickText([obj.her, obj.mine, obj.left], '尚未记录');
      const him = pickText([obj.him, obj.theirs, obj.right], '尚未记录');
      const gap = pickText([obj.gap, obj.unknown, obj.missing, obj.note], '尚未明确');
      return detail(i, `<h3 class="ledger-dim">${esc(dim)}</h3><div class="ledger-sheet"><div class="ledger-side her"><div class="side-head">${esc(herLabel)}</div><p>${esc(her)}</p></div><div class="ledger-spine" aria-hidden="true"></div><div class="ledger-side him"><div class="side-head">${esc(himLabel)}</div><p>${esc(him)}</p></div></div><div class="ledger-gap"><div class="gap-line"><span class="tag">还没说清的事</span><span class="txt">${esc(gap)}</span></div>${bookLink(partFor(2), '读这一段')}</div>`, i === 0 ? 'picked' : '');
    }).join('');
    ledgerSlide = scene(2, `${slideHeader(2, ledgerTitle, ledgerSubtitle, '两个人的投入与缺口')}<div id="ledger">${ledgerTabs}${panel(ledgerDetails, 'ledger-panel')}</div>`, 'slide--ledger');
  }

  const cycleTitle = pickText([cycle.title, '越解释越沉默的闭环'], '越解释越沉默的闭环');
  const cycleSubtitle = pickText([cycle.subtitle], '');
  let cycleSlide;
  if (!cycleNodes.length) {
    cycleSlide = scene(3, `${slideHeader(3, cycleTitle, cycleSubtitle, '越解释越沉默的闭环')}<div id="cycle"><div class="empty-card">闭环节点暂未收录。</div></div>`, 'slide--cycle');
  } else {
    const count = cycleNodes.length;
    const center = 320;
    const radius = 192;
    const angles = cycleNodes.map((_, i) => (-Math.PI / 2) + (i * Math.PI * 2) / count);
    const points = angles.map(angle => [center + radius * Math.cos(angle), center + radius * Math.sin(angle)]);
    const segments = count > 1 ? angles.map((_, i) => {
      const a1 = (-Math.PI / 2) + (i * Math.PI * 2) / count + 0.18;
      const a2 = (-Math.PI / 2) + ((i + 1) * Math.PI * 2) / count - 0.18;
      const large = a2 - a1 > Math.PI ? 1 : 0;
      const x1 = center + radius * Math.cos(a1);
      const y1 = center + radius * Math.sin(a1);
      const x2 = center + radius * Math.cos(a2);
      const y2 = center + radius * Math.sin(a2);
      return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} A${radius} ${radius} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" marker-end="url(#vrrCycleTip)"/>`;
    }).join('') : '';
    const cycleSvg = `<svg class="map-svg" aria-hidden="true" viewBox="0 0 640 640">
<defs>
<linearGradient id="vrrCycleOrbit"><stop stop-color="#C8B6FF"/><stop offset=".5" stop-color="#F6D49B"/><stop offset="1" stop-color="#C8B6FF"/></linearGradient>
<radialGradient id="vrrCycleCoreGlow"><stop stop-color="rgba(246,212,155,.20)"/><stop offset="1" stop-color="rgba(246,212,155,0)"/></radialGradient>
<filter id="vrrCycleBlur"><feGaussianBlur stdDeviation="8"/></filter>
<filter id="vrrCycleGlow"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<marker id="vrrCycleTip" markerWidth="7" markerHeight="7" refX="5.6" refY="3.5" orient="auto"><path d="M0 0L7 3.5L0 7Z" fill="#C8B6FF"/></marker>
</defs>
<circle cx="320" cy="320" r="192" fill="none" stroke="url(#vrrCycleOrbit)" stroke-width="12" stroke-opacity=".18" filter="url(#vrrCycleBlur)"/>
<circle cx="320" cy="320" r="192" fill="none" stroke="url(#vrrCycleOrbit)" stroke-width="1.6"/>
<g fill="none" stroke="url(#vrrCycleOrbit)" stroke-width="2.2" stroke-linecap="round">${segments}</g>
<circle cx="320" cy="320" r="96" fill="url(#vrrCycleCoreGlow)"/>
<path id="vrrCyclePath" d="M320 128 A192 192 0 1 1 319.9 128" fill="none"/>
<circle id="vrrCycleFlow" r="4.5" fill="#F6D49B" filter="url(#vrrCycleGlow)"><animateMotion dur="18s" repeatCount="indefinite" rotate="auto"><mpath href="#vrrCyclePath"/></animateMotion></circle>
<circle id="vrrCycleTail" r="2" fill="#C8B6FF"><animateMotion dur="18s" begin="-0.35s" repeatCount="indefinite"><mpath href="#vrrCyclePath"/></animateMotion></circle>
</svg>`;
    const cycleNodeWidth = count <= 5 ? 132 : count <= 7 ? 108 : 88;
    const centerLabel = pickText([cycle.centerLabel, cycle.center, '想靠近'], '想靠近');
    const cycleButtons = cycleNodes.map((node, i) => {
      const obj = isObj(node) ? node : { short: node };
      const short = pickText([obj.short, obj.label, obj.title, obj.name], '节点 ' + (i + 1));
      const x = points[i][0] / 640 * 100;
      const y = points[i][1] / 640 * 100;
      return `<button type="button" data-pick="${i}" aria-pressed="${i === 0}" class="cycle-node" style="left:${x.toFixed(3)}%;top:${y.toFixed(3)}%">${esc(short)}</button>`;
    }).join('');
    const cycleDetails = cycleNodes.map((node, i) => {
      const obj = isObj(node) ? node : { short: node };
      const short = pickText([obj.short, obj.label, obj.title, obj.name], '节点 ' + (i + 1));
      const desc = pickText([obj.detail, obj.desc, obj.text, obj.description], '尚未记录');
      const metaRows = [
        ['触发情境', pickText([obj.trigger], '')],
        ['内在消耗', pickText([obj.innerCost], '')],
        ['推向下一环', pickText([obj.feedsNext], '')]
      ].filter(([, val]) => val).map(([label, val]) => `<div class="cycle-meta-row"><span class="mk">${esc(label)}</span><span>${esc(val)}</span></div>`).join('');
      return detail(i, `<div class="label">${two(i + 1)} / ${two(count)}</div><h3>${esc(short)}</h3><p>${esc(desc)}</p>${metaRows ? `<div class="cycle-meta">${metaRows}</div>` : ''}`, i === 0 ? 'picked' : '');
    }).join('');
    const cycleInsight = pickText([cycle.insight, cycle.note], '');
    cycleSlide = scene(3, `${slideHeader(3, cycleTitle, cycleSubtitle, '越解释越沉默的闭环')}
<div class="visual" id="cycle">
<div class="map" style="--node-w:${cycleNodeWidth}px">${cycleSvg}<i class="core-halo" aria-hidden="true"></i><div class="core">${STAR_SVG}<span>${esc(centerLabel)}</span></div>${cycleButtons}</div>
<div class="cycle-aside">${panel(cycleDetails, 'cycle-card')}<div class="cycle-foot"><button type="button" class="cycle-next" data-step="1">下一环 →</button></div></div>
</div>
${cycleInsight ? `<p class="insight"><span>${esc(cycleInsight)}</span>${bookLink(partFor(3), '读这一段')}</p>` : ''}`, 'slide--cycle');
  }

  const breachTitle = pickText([breaches.title, '沿着破口追到判断起点'], '沿着破口追到判断起点');
  const breachSubtitle = pickText([breaches.subtitle], '');
  let breachSlide;
  if (!breachItems.length) {
    breachSlide = scene(4, `${slideHeader(4, breachTitle, breachSubtitle, '沿着破口追到判断起点')}<div id="breaches"><div class="empty-card">破口记录暂未收录。</div></div>`, 'slide--breaches');
  } else {
    const count = breachItems.length;
    const desktopCenter = [310, 220];
    const mobileCenter = [180, 146];
    const desktopRx = 178;
    const desktopRy = 152;
    const mobileRx = 108;
    const mobileRy = 96;
    const angles = breachItems.map((_, i) => (-Math.PI / 2) + (i * Math.PI * 2) / count);
    const desktopPts = angles.map(angle => [desktopCenter[0] + desktopRx * Math.cos(angle), desktopCenter[1] + desktopRy * Math.sin(angle)]);
    const mobilePts = angles.map(angle => [mobileCenter[0] + mobileRx * Math.cos(angle), mobileCenter[1] + mobileRy * Math.sin(angle)]);
    const breachEdge = (px, py, cx, cy, i, scope) => {
      const dx = px - cx;
      const dy = py - cy;
      const c1x = cx + dx * 0.32 + dy * 0.14;
      const c1y = cy + dy * 0.32 - dx * 0.14;
      const c2x = cx + dx * 0.72 + dy * 0.08;
      const c2y = cy + dy * 0.72 - dx * 0.08;
      const path = `M${cx} ${cy} C${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${px.toFixed(1)} ${py.toFixed(1)}`;
      const key = scope + '-' + i;
      return `<path data-edge="${key}" d="${path}"/><path class="edge-flow" data-flow="${key}" d="${path}"/>`;
    };
    const desktopEdges = desktopPts.map((point, i) => breachEdge(point[0], point[1], desktopCenter[0], desktopCenter[1], i, 'D')).join('');
    const mobileEdges = mobilePts.map((point, i) => breachEdge(point[0], point[1], mobileCenter[0], mobileCenter[1], i, 'M')).join('');
    const desktopSvg = `<svg class="breach-svg breach-svg--desktop" aria-hidden="true" data-scope="D" viewBox="0 0 620 440">
<defs><radialGradient id="vrrGoldRadialD"><stop stop-color="rgba(255,213,138,.55)"/><stop offset=".45" stop-color="rgba(245,166,91,.18)"/><stop offset="1" stop-color="rgba(245,166,91,0)"/></radialGradient><filter id="vrrGlowCyanD"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
<circle cx="310" cy="220" r="140" fill="url(#vrrGoldRadialD)"/>
${desktopEdges}
</svg>`;
    const mobileSvg = `<svg class="breach-svg breach-svg--mobile" aria-hidden="true" data-scope="M" viewBox="0 0 360 300">
<defs><radialGradient id="vrrGoldRadialM"><stop stop-color="rgba(255,213,138,.55)"/><stop offset=".45" stop-color="rgba(245,166,91,.18)"/><stop offset="1" stop-color="rgba(245,166,91,0)"/></radialGradient><filter id="vrrGlowCyanM"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
<circle cx="180" cy="146" r="88" fill="url(#vrrGoldRadialM)"/>
${mobileEdges}
</svg>`;
    const breachCore = `<div class="breach-core" style="--core-x-d:50%;--core-y-d:50%;--core-x-m:${(mobileCenter[0] / 360 * 100).toFixed(3)}%;--core-y-m:${(mobileCenter[1] / 300 * 100).toFixed(3)}%"><svg viewBox="0 0 44 44" class="core-star" aria-hidden="true"><path fill="currentColor" d="M22 2Q24 20 42 22Q24 24 22 42Q20 24 2 22Q20 20 22 2Z"/></svg><span class="core-label">${esc(pickText([breaches.centerLabel, breaches.center, '判断起点'], '判断起点'))}</span></div>`;
    const breachButtons = breachItems.map((item, i) => {
      const obj = isObj(item) ? item : { title: item };
      const nodeTitle = pickText([obj.title, obj.name, obj.label], '破口 ' + (i + 1));
      const xd = desktopPts[i][0] / 620 * 100;
      const yd = desktopPts[i][1] / 440 * 100;
      const xm = mobilePts[i][0] / 360 * 100;
      const ym = mobilePts[i][1] / 300 * 100;
      return `<button type="button" data-pick="${i}" aria-pressed="${i === 0}" class="breach-node" style="--x-d:${xd.toFixed(3)}%;--y-d:${yd.toFixed(3)}%;--x-m:${xm.toFixed(3)}%;--y-m:${ym.toFixed(3)}%"><span class="bdot" aria-hidden="true"></span><span class="btxt">${esc(nodeTitle)}</span></button>`;
    }).join('');
    const breachDetails = breachItems.map((item, i) => {
      const obj = isObj(item) ? item : { title: item };
      const domain = pickText([obj.domain, obj.tag], '破口');
      const nodeTitle = pickText([obj.title, obj.name, obj.label], '破口 ' + (i + 1));
      const surface = pickText([obj.surface, obj.trigger, obj.event, obj.surf], '尚未记录');
      const inner = pickText([obj.midLayerPattern, obj.innerCost, obj.mechanism, obj.inner, obj.cost, obj.process], '尚未记录');
      const axiom = pickText([obj.rootAxiom, obj.axiom, obj.coreBelief, obj.belief, obj.assumption, obj.judgment, obj.bottomLine], '尚未记录');
      let feedsHtml = '';
      if (Array.isArray(obj.crossLinks) && obj.crossLinks.length) {
        const rows = obj.crossLinks.map(lk => {
          if (isObj(lk)) {
            const ref = pickText([lk.to], '').trim();
            const how = pickText([lk.how, lk.desc, lk.detail], '').replace(/[；;]+$/g, '').trim();
            if (!how && !ref) return '';
            return ref
              ? `<li><span class="trace-ref">${esc(ref)}</span><span>${esc(how)}</span></li>`
              : `<li><span>${esc(how)}</span></li>`;
          }
          const raw = toText(lk, '').replace(/[；;]+$/g, '').trim();
          return raw ? `<li><span>${esc(raw)}</span></li>` : '';
        }).filter(Boolean);
        if (rows.length) feedsHtml = `<ul class="trace-links">${rows.join('')}</ul>`;
      }
      if (!feedsHtml) {
        const rawFeeds = pickText([obj.feedsNext, obj.next, obj.crossLink, obj.link, obj.feeds], '尚未标注下一环');
        const parts = rawFeeds.split(/[；;]+/).map(s => s.trim()).filter(Boolean);
        feedsHtml = parts.length > 1
          ? `<ul class="trace-links">${parts.map(part => `<li><span>${esc(part)}</span></li>`).join('')}</ul>`
          : `<p>${esc(rawFeeds)}</p>`;
      }
      const herNeed = pickText([obj.herNeed, obj.need, obj.myNeed], '尚未记录');
      const hisBoundary = pickText([obj.hisBoundary, obj.boundary, obj.otherBoundary], '尚未记录');
      const question = pickText([obj.keyQuestion, obj.question, obj.inquiry, obj.ask], '');
      return detail(i, `<div class="eyebrow"><span>${esc(domain)}</span></div><h3>${esc(nodeTitle)}</h3>
<div class="trace-chain">
<div class="trace-step"><span class="trace-k">表面触发</span><p>${esc(surface)}</p></div>
<div class="trace-step"><span class="trace-k">中层机制</span><p>${esc(inner)}</p></div>
<div class="trace-step"><span class="trace-k">底层判断公理</span><p>${esc(axiom)}</p></div>
<div class="trace-step"><span class="trace-k">跨破口关联</span>${feedsHtml}</div>
</div>
<div class="split">${pair('你盼望的', herNeed)}${pair('还要听他怎么说', hisBoundary)}</div>
${question ? `<p class="trace-question">可以追问：${esc(question)}</p>` : ''}`, i === 0 ? 'picked' : '');
    }).join('');
    breachSlide = scene(4, `${slideHeader(4, breachTitle, breachSubtitle, '沿着破口追到判断起点')}
<div class="visual breach-visual" id="breaches">
<div class="breach-map">${desktopSvg}${mobileSvg}${breachCore}${breachButtons}</div>
${panel(breachDetails, 'breach-panel')}
</div>`, 'slide--breaches');
  }

  const quoteTitle = pickText([quoteMeta.title, story.quoteTitle, '那些改变关系走向的原话'], '那些改变关系走向的原话');
  const quoteSubtitle = pickText([quoteMeta.subtitle, quoteMeta.note, story.quoteSubtitle], '');
  let quoteBody;
  if (!quoteItems.length) {
    quoteBody = '<div class="empty-card">原话切片暂未收录。完整文字里或许还有更多线索。</div>';
  } else {
    const quoteCardsHtml = quoteItems.map(item => {
      const obj = isObj(item) ? item : { quote: item };
      const quoteText = pickText([obj.quote, obj.raw, obj.text, obj.line, obj.content], '尚未记录原话');
      const sceneText = pickText([obj.scene, obj.where, obj.context, obj.moment, obj.title], '');
      const changed = pickText([obj.whatChanged, obj.change, obj.impact, obj.shift, obj.changed, obj.effect], '');
      const calmNote = pickText([obj.boundaryNote, obj.note, obj.calmNote, obj.reflection, obj.takeaway, obj.why], '');
      const who = pickText([obj.speaker, obj.who, obj.role], '原话切片');
      return `<article class="quote-card"><div><span class="quote-tag">${esc(who)}</span></div><blockquote class="quote-text">“${esc(quoteText)}”</blockquote>${sceneText ? `<div class="quote-row"><span>场景</span><p>${esc(sceneText)}</p></div>` : ''}${changed ? `<div class="quote-row"><span>改变了什么</span><p>${esc(changed)}</p></div>` : ''}${calmNote ? `<div class="quote-note"><span>冷静注记</span><p>${esc(calmNote)}</p></div>` : ''}</article>`;
    }).join('');
    quoteBody = `<div class="quote-grid">${quoteCardsHtml}</div>`;
  }
  const quoteSlide = scene(5, `${slideHeader(5, quoteTitle, quoteSubtitle, '那些改变关系走向的原话')}<div id="quotes">${quoteBody}</div>`, 'slide--quotes');

  const mirrorTitle = pickText([isObj(mirrorsRaw) ? mirrorsRaw.title : null, '同一件事的两面镜子'], '同一件事的两面镜子');
  const mirrorSubtitle = pickText([isObj(mirrorsRaw) ? mirrorsRaw.subtitle : null], '');
  const leftLabel = pickText([mirrorLeft.label, mirrorLeft.title, '这一面'], '这一面');
  const rightLabel = pickText([mirrorRight.label, mirrorRight.title, '另一面'], '另一面');
  const leftPoints = listOf(mirrorLeft.points ?? mirrorLeft.items ?? mirrorLeft.list);
  const rightPoints = listOf(mirrorRight.points ?? mirrorRight.items ?? mirrorRight.list);
  const leftBlind = listOf(mirrorLeft.blindSpots ?? mirrorLeft.unknowns ?? mirrorLeft.blind);
  const rightBlind = listOf(mirrorRight.blindSpots ?? mirrorRight.unknowns ?? mirrorRight.blind);
  const hasMirrors = leftPoints.length || rightPoints.length || leftBlind.length || rightBlind.length || mirrorLeftRaw != null || mirrorRightRaw != null;
  let mirrorSlide;
  if (!hasMirrors) {
    mirrorSlide = scene(6, `${slideHeader(6, mirrorTitle, mirrorSubtitle, '同一件事的两面镜子')}<div id="mirrors"><div class="empty-card">两面镜子暂未收录。</div></div>`, 'slide--mirrors');
  } else {
    const mirrorTabs = `<div class="mirror-tabs" role="group" aria-label="选择镜子的一面">${pick(0, esc(leftLabel))}${pick(1, esc(rightLabel))}</div>`;
    const mirrorDetails = [
      detail(0, `<div class="mirror-side left"><h3>${esc(leftLabel)}</h3>${bul(leftPoints)}<div class="mirror-unknown"><div class="eyebrow">也值得想一想</div>${bul(leftBlind)}</div></div>`, 'picked'),
      `<div class="mirror-axis" aria-hidden="true"></div>`,
      detail(1, `<div class="mirror-side right"><h3>${esc(rightLabel)}</h3>${bul(rightPoints)}<div class="mirror-unknown"><div class="eyebrow">还不能替对方回答</div>${bul(rightBlind)}</div></div>`, '')
    ].join('');
    mirrorSlide = scene(6, `${slideHeader(6, mirrorTitle, mirrorSubtitle, '同一件事的两面镜子')}<div id="mirrors">${mirrorTabs}<div class="details mirror-grid">${mirrorDetails}</div></div>`, 'slide--mirrors');
  }

  const pathsTitle = pickText([pathsMeta.title, story.pathsTitle, '做决定前的两条路'], '做决定前的两条路');
  const pathsSubtitle = pickText([pathsMeta.subtitle, story.pathsSubtitle], '');
  const rawVerdict = story.directVerdict ?? pathsMeta.directVerdict ?? pathsMeta.verdict ?? '';
  const verdictHead = isObj(rawVerdict) ? pickText([rawVerdict.headline, rawVerdict.title], '') : '';
  const verdictBody = isObj(rawVerdict) ? pickText([rawVerdict.body, rawVerdict.text, rawVerdict.summary], '') : pickText([rawVerdict], '');
  const verdictText = verdictBody || verdictHead || '两条路都值得被认真衡量，不必急着在情绪里定案。';
  let pathsBody;
  if (!pathItems.length) {
    pathsBody = `<div class="empty-card">双路径推演暂未收录。</div><div class="verdict"><span class="verdict-k">${esc(verdictHead || '直答结论')}</span><p>${esc(verdictText)}</p></div>`;
  } else {
    const pathCards = pathItems.map((item, i) => {
      const obj = isObj(item) ? item : { title: item };
      const letter = String.fromCharCode(65 + (i % 26));
      const pathTitle = pickText([obj.label, obj.title, obj.name], '路径 ' + letter);
      const horizon = pickText([obj.horizon], '');
      const summary = pickText([obj.premise, obj.summary, obj.desc, obj.description, obj.note], '');
      const rawPoints = obj.redLines ?? obj.points ?? obj.steps ?? obj.items ?? obj.list;
      const points = Array.isArray(rawPoints) ? rawPoints : listOf(rawPoints);
      const signals = pickText([obj.signals], '');
      const tone = i % 2 === 0 ? 'a' : 'b';
      const list = points.length
        ? points.map(point => isObj(point)
          ? `<li><strong>${esc(pickText([point.title, point.label], ''))}</strong>${pickText([point.detail, point.desc, point.text], '') ? '：' + esc(pickText([point.detail, point.desc, point.text], '')) : ''}</li>`
          : `<li>${esc(toText(point, ''))}</li>`).join('')
        : '<li>尚未列出具体步骤</li>';
      return `<article class="path-card path-${tone}"><div class="path-head"><span class="path-badge">${esc(horizon || ('路径 ' + letter))}</span><h3>${esc(pathTitle)}</h3></div>${summary ? `<p class="path-summary">${esc(summary)}</p>` : ''}<ul class="path-points">${list}</ul>${signals ? `<p class="path-note">${esc(signals)}</p>` : ''}</article>`;
    }).join('');
    const pathNote = pickText([pathsMeta.note, pathsMeta.footnote], '');
    const showPathNote = pathNote && toText(pathNote, '') !== toText(pathsSubtitle, '');
    pathsBody = `<div class="verdict verdict--top"><span class="verdict-k">${esc(verdictHead || '直答结论')}</span><p>${esc(verdictText)}</p></div><div class="path-grid">${pathCards}</div>${showPathNote ? `<p class="path-note">${esc(pathNote)}</p>` : ''}`;
  }
  const pathsSlide = scene(7, `${slideHeader(7, pathsTitle, pathsSubtitle, '做决定前的两条路')}<div id="paths">${pathsBody}</div>`, 'slide--paths');

  let scriptsSlide;
  if (isHighRisk) {
    const guideCards = HIGH_RISK_GUIDE_STEPS.map(step =>
      `<article class="safety-guide-card"><div class="sg-head"><span class="sg-num">${esc(step.num)}</span><h3>${esc(step.title)}</h3></div><p>${esc(step.desc)}</p></article>`
    ).join('');
    scriptsSlide = scene(8, `${slideHeader(8, '先护住安全，再谈沟通', '高风险情境下已收起常规沟通话术，先确认安全与支持', '先护住安全，再谈沟通')}<div id="scripts" class="safety-guide-panel" role="region" aria-label="安全行动与求助指引"><p class="safety-guide-intro">${esc(safetyNoticeText)}</p><div class="safety-guide-grid">${guideCards}</div></div>`, 'slide--scripts');
  } else {
    const scriptsTitle = pickText([scriptsMeta.title, story.scriptTitle, '遇到僵局，可以这样开口'], '遇到僵局，可以这样开口');
    const scriptsSubtitle = pickText([scriptsMeta.subtitle, story.scriptSubtitle], '');
    let scriptsBody;
    if (!scriptItems.length) {
      scriptsBody = '<div class="empty-card">边界话术暂未收录。先记住三个顺序：说事实，说感受，说边界。</div>';
    } else {
      const scriptTabs = scriptItems.map((item, i) => {
        const obj = isObj(item) ? item : { scene: item };
        const sceneText = pickText([obj.scene, obj.title, obj.label, obj.situation], '场景 ' + (i + 1));
        return `<button type="button" role="tab" id="script-tab-${i}" data-script-pick="${i}" aria-selected="${i === 0}" aria-controls="script-panel-${i}">${esc(sceneText)}</button>`;
      }).join('');
      const scriptPanels = scriptItems.map((item, i) => {
        const obj = isObj(item) ? item : { scene: item };
        const oldLoop = pickText([obj.old, obj.oldLoop, obj.loop, obj.before, obj.stuck], '旧回路暂未记录');
        const fresh = pickText([obj.newBoundary, obj.new, obj.newScript, obj.phrase, obj.script, obj.boundary, obj.after], '新说法暂未记录');
        const why = pickText([obj.whyItWorks, obj.why, obj.reason, obj.effect, obj.note], '把事实和边界分开，能让对话从防御回到合作。');
        return `<div class="script-detail${i === 0 ? ' is-active' : ''}" id="script-panel-${i}" role="tabpanel" aria-labelledby="script-tab-${i}" data-script-detail="${i}">
<div class="script-pair">
<div class="script-side old"><div class="side-kicker">旧回路</div><p>${esc(oldLoop)}</p></div>
<div class="script-side new"><div class="side-kicker">新边界</div><p class="script-new-text">${esc(fresh)}</p><div class="script-actions"><button type="button" class="copy-btn" data-copy-script="${i}">复制新话术</button><span class="copy-status" aria-live="polite"></span></div></div>
</div>
<div class="why"><h4>为什么有效</h4><p>${esc(why)}</p></div>
</div>`;
      }).join('');
      scriptsBody = `<div class="script-tabs" role="tablist" aria-label="选择僵局场景">${scriptTabs}</div><div class="script-panel">${scriptPanels}</div>`;
    }
    scriptsSlide = scene(8, `${slideHeader(8, scriptsTitle, scriptsSubtitle, '遇到僵局，可以这样开口')}<div id="scripts">${scriptsBody}</div>`, 'slide--scripts');
  }

  const closingQuote = pickText([closing.quote, closing.headline, story.closingQuote], '愿你在看清之后，仍能温柔而清醒地选择。');
  const closingNote = pickText([closing.note, closing.follow, story.closingNote], '');
  const closingQuestions = listOf(closing.questions).map(q => toText(q, '')).filter(Boolean).slice(0, 2);
  const closingQuestionsHtml = closingQuestions.length
    ? `<div class="closing-questions">${closingQuestions.map(q => `<p>${esc(q)}</p>`).join('')}</div>`
    : '';
  const aiHandoffPrompt = pickText([story.aiHandoffPrompt, story.handoffPrompt, closing.aiHandoffPrompt, closing.handoff, options.aiHandoffPrompt], '请阅读这份关系回望，保留事实、感受与边界，继续整理下一步。');
  const anchorMeterText = pickText([anchors.subtitle, anchors.note, '每勾选一项，就把下一步握回手里。'], '每勾选一项，就把下一步握回手里。');
  let anchorBlock;
  if (!anchorItems.length) {
    anchorBlock = '<div id="anchors" class="anchor-block"><p class="empty-note">当下锚点暂未收录。</p></div>';
  } else {
    const total = anchorItems.length;
    const ticks = anchorItems.map((_, i) => {
      const angle = (-Math.PI / 2) + (i * Math.PI * 2) / total;
      const x = 36 + 32 * Math.cos(angle);
      const y = 36 + 32 * Math.sin(angle);
      return `<circle class="ring-tick" data-tick="${i}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.5"/>`;
    }).join('');
    const tasks = anchorItems.map((item, i) => {
      const obj = isObj(item) ? item : { title: item };
      const anchorTitle = pickText([obj.title, obj.label, obj.name], '锚点 ' + (i + 1));
      const anchorDesc = pickText([obj.desc, obj.description, obj.note], '');
      return `<label class="anchor-card"><input type="checkbox" value="${i}"><span class="anchor-index">${two(i + 1)}</span><span class="anchor-copy"><strong>${esc(anchorTitle)}</strong>${anchorDesc ? `<span>${esc(anchorDesc)}</span>` : ''}</span></label>`;
    }).join('');
    anchorBlock = `<div id="anchors" class="anchor-block">
<div class="anchor-progress">
<div class="ring-wrap" aria-hidden="true"><svg viewBox="0 0 72 72"><defs><linearGradient id="vrrAnchorGrad"><stop stop-color="#F5A65B"/><stop offset="1" stop-color="#8AE3FF"/></linearGradient><filter id="vrrAnchorGlow"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><circle class="ring-track" cx="36" cy="36" r="30"/><circle class="ring-arc" cx="36" cy="36" r="30" filter="url(#vrrAnchorGlow)"/>${ticks}</svg><output id="doneCount" aria-live="polite">0 / ${total}</output></div>
<div class="anchor-meter"><progress max="${total}" value="0" aria-label="已厘清的事项"></progress><span>${esc(anchorMeterText)}</span></div>
</div>
<div class="tasks">${tasks}</div>
</div>`;
  }
  const keepsakeCorners = `<svg class="keepsake-corners" aria-hidden="true" viewBox="0 0 760 460" preserveAspectRatio="none"><g fill="none" stroke="currentColor" stroke-width="1"><path d="M26 62V26H62M698 26H734V62M26 398V434H62M698 434H734V398"/></g><g fill="currentColor"><path d="M26 14l4 4-4 4-4-4Z M734 14l4 4-4 4-4-4Z M26 438l4 4-4 4-4-4Z M734 438l4 4-4 4-4-4Z"/></g></svg>`;
  const closingSlide = scene(9, `<div id="closing" class="keepsake">
${keepsakeCorners}
<div class="closing-star" aria-hidden="true">${STAR_SVG}</div>
<div class="eyebrow center"><span>10</span><i aria-hidden="true"></i><span>写给你</span></div>
${anchorBlock}
<h2 id="h9" class="closing-quote">${formatClosingQuote(closingQuote, '愿你在看清之后，仍能温柔而清醒地选择。')}</h2>
${closingNote ? `<p class="follow">${esc(closingNote)}</p>` : ''}
${closingQuestionsHtml}
${renderSafetyBanner('closing-safety')}
<div class="ray" aria-hidden="true"></div>
<div class="finish">
${bookLink(partFor(9), '查看完整文字')}
<button type="button" class="copy-handoff" id="copyHandoff">复制交接摘要</button>
<a href="#slide=0" class="back-top">回到开篇 ↑</a>
</div>
<div id="handoffText" hidden>${esc(aiHandoffPrompt)}</div>
<span id="handoffStatus" class="copy-status" aria-live="polite"></span>
</div>`, 'slide--anchors slide--closing');

  const slidesHtml = [coverSlide, timelineSlide, ledgerSlide, cycleSlide, breachSlide, quoteSlide, mirrorSlide, pathsSlide, scriptsSlide, closingSlide].join('\n');
  const dotsHtml = chapters.map((chapter, i) => `<a href="#slide=${i}" aria-label="${two(i + 1)} ${esc(chapter)}" title="${esc(chapter)}"><span>${esc(chapter)}</span></a>`).join('');
  const tocOptions = tocEntries.map(entry => `<option value="${entry.idx}">${esc(entry.text.replace(/\*\*/g, ''))}</option>`).join('');
  const tocSelect = tocEntries.length
    ? `<label>全文目录 <select id="toc" aria-label="选择章节">${tocOptions}</select></label>`
    : '<label>全文目录 <select id="toc" aria-label="选择章节" disabled><option value="0">全文</option></select></label>';
  const clientScript = CLIENT_JS.replace('__STORAGE_KEY__', () => jsStringLiteral(storageKey));

  return `<!doctype html>
<html lang="zh-CN" class="ready"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(brand)} · ${esc(title)}</title><style>${CSS}</style></head>
<body>
<a class="skip" href="#main">跳到正文</a>
<div class="sky" aria-hidden="true">${moods}${sky}</div>
<header class="top"><a href="#slide=0" class="brand">${STAR_SVG}${esc(brand)}</a><span id="here">01 / 10</span>${bookLink(0, '读完整报告')}</header>
<nav class="dots" aria-label="章节">${dotsHtml}</nav>
<main id="main" tabindex="-1">${slidesHtml}</main>
<dialog id="reader" aria-label="完整文字报告"><div id="reading"><div class="paper"><div class="tools">${tocSelect}<button type="button" id="close">关闭 ×</button></div><article id="report">${articleHtml}</article><a class="back" href="#slide=0">回到开篇 ↑</a></div></div></dialog>
<script>${clientScript}</script>
</body></html>`;
}
