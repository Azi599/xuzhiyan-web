import { atomicFile, processAlive, withStoreLock } from './store_io.mjs';
// 许知言运行自动更新器（零第三方依赖、零阻塞后台静默更新）
// 设计参考自：1 小时检查缓存 + 排他文件锁防并发 + 完整性与魔数校验 + 原子防锁替换 + 保护本地 data/.env。
// 开关：设环境变量 XZY_NO_AUTO_UPDATE=1 可关闭自动更新。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_WEB_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_UPDATE_REPO = 'Azi599/xuzhiyan-web';
export const DEFAULT_UPDATE_BRANCH = 'main';
export const UPDATE_CHECK_TTL_MS = 60 * 60 * 1000; // 1 小时检查缓存
export const AUTO_UPDATE_LOCK_TTL_MS = 5 * 60 * 1000; // 5 分钟锁超时回收
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 5000;
const MAX_LONG_NAME_BYTES = 4096;
const WASM_MAGIC = Buffer.from([0x00, 0x61, 0x73, 0x6d]);
const UPDATE_REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const UPDATE_BRANCH_RE = /^[A-Za-z0-9._/-]{1,128}$/;
const WIN_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function assertValidRepoBranch(repo, branch) {
  if (!UPDATE_REPO_RE.test(repo) || repo.includes('..')) {
    throw new Error('更新仓库名称格式无效');
  }
  if (
    !UPDATE_BRANCH_RE.test(branch) ||
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.includes('..') ||
    branch.includes('//')
  ) {
    throw new Error('更新分支名称格式无效');
  }
}

export const REQUIRED_FILES = Object.freeze([
  'index.html','styles.css','app.js','graph_engine.js','graph_data.js','graph_kernel.wasm',
  'graph_kernel_loader.js','version.json','server/report_server.mjs','server/auto_update.mjs',
  'server/analyzer.mjs','server/auth_store.mjs','server/store_io.mjs','server/kb_index.mjs',
  'server/graph_catalog.json','server/cognition_engine.mjs','server/visual_report_renderer.mjs',
  'server/llm_client.mjs','server/mcp_http.mjs','server/mcp_core.mjs','server/mcp_server.mjs',
  'server/xzy_advisor_bridge.py','server/eval_suite.mjs'
]);

export function isAutoUpdateDisabled(env = process.env) {
  const v = String(env.XZY_NO_AUTO_UPDATE || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

function getPaths(rootDir = DEFAULT_WEB_ROOT) {
  const dataDir = path.join(rootDir, 'data');
  return {
    dataDir,
    cacheFile: path.join(dataDir, 'update_check.json'),
    installedFile: path.join(dataDir, 'installed_version.json'),
    statusFile: path.join(dataDir, 'update_status.json'),
    lockFile: path.join(dataDir, 'auto_update.lock'),
    versionFile: path.join(rootDir, 'version.json')
  };
}

function readJsonSafe(fp) {
  try {
    if (!fs.existsSync(fp)) return null;
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(fp, data) {
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
  let renamed = false;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, fp);
    renamed = true;
  } finally {
    if (!renamed) {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }
}

export function compareSemver(remoteVer, localVer) {
  const a = String(remoteVer || '').trim().replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const b = String(localVer || '').trim().replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

export function isProtectedRelPath(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (!norm) return true;
  if (norm === 'data' || norm.startsWith('data/')) return true;
  if (norm === '.git' || norm.startsWith('.git/')) return true;
  if (norm === 'node_modules' || norm.startsWith('node_modules/')) return true;
  if (norm === '__pycache__' || norm.includes('/__pycache__/') || norm.endsWith('.pyc')) return true;
  const base = path.posix.basename(norm);
  if (base === '.env' || base.startsWith('.env.')) return true;
  return false;
}

export function tryAcquireUpdateLock(lockDir, ttlMs = AUTO_UPDATE_LOCK_TTL_MS) {
  const dir = lockDir;
  const lockFile = path.join(dir, 'auto_update.lock');
  fs.mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    const ownerToken = crypto.randomBytes(12).toString('hex');
    try {
      const fd = fs.openSync(lockFile, 'wx');
      try {
        fs.writeSync(fd, `${process.pid} ${Date.now()} ${ownerToken}\n`);
      } finally {
        fs.closeSync(fd);
      }
      let released = false;
      return {
        ok: true,
        lockFile,
        ownerToken,
        release() {
          if (released) return;
          released = true;
          try {
            const st = fs.lstatSync(lockFile);
            if (st.isSymbolicLink() || !st.isFile()) return;
            const content = fs.readFileSync(lockFile, 'utf8').trim();
            if (!content.endsWith(ownerToken)) return;
            const tomb = `${lockFile}.rel.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
            fs.renameSync(lockFile, tomb);
            try { fs.unlinkSync(tomb); } catch {}
          } catch {}
        }
      };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        try {
          const st = fs.lstatSync(lockFile);
          if (st.isFile() && !st.isSymbolicLink() && Date.now() - st.mtimeMs > ttlMs) {
            const pid=Number(fs.readFileSync(lockFile,'utf8').split(/\s+/)[0]);
            if (processAlive(pid)) return {ok:false,lockFile,release(){}};

            const tomb = `${lockFile}.stale.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
            fs.renameSync(lockFile, tomb);
            try { fs.unlinkSync(tomb); } catch {}
            continue;
          }
        } catch {
          continue;
        }
        return { ok: false, lockFile, release() {} };
      }
      return { ok: false, lockFile, error: err?.message || String(err), release() {} };
    }
  }
  return { ok: false, lockFile, release() {} };
}

function readCString(buf, start, end) {
  let i = start;
  while (i < end && buf[i] !== 0) i++;
  return buf.slice(start, i).toString('utf8');
}

function parseOctal(buf, start, end) {
  const s = readCString(buf, start, end).trim();
  if (!s) return 0;
  const n = parseInt(s, 8);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function stripTopLevelDir(rawPath) {
  const norm = String(rawPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const idx = norm.indexOf('/');
  if (idx < 0) return '';
  return norm.slice(idx + 1);
}

function assertSafeRelPath(rel) {
  const norm = String(rel || '').replace(/\\/g, '/');
  if (!norm || norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || /[\u0000-\u001f\u007f]/.test(norm)) {
    throw new Error(`非法归档路径: ${rel}`);
  }
  const parts = norm.split('/');
  if (parts.some(p => p === '..' || p === '' || p === '.' || /[. ]$/.test(p) || WIN_RESERVED_NAME_RE.test(p))) {
    throw new Error(`归档包含越界或异常路径: ${rel}`);
  }
  return parts.join('/');
}

/**
 * 纯 JS 标准 POSIX ustar tar 解析器（支持 LongLink 'L' 与路径穿越拦截）
 */
export function parseTarBuffer(tarBuf) {
  const files = new Map();
  let offset = 0;
  let pendingLongName = null;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) { allZero = false; break; }
    }
    if (allZero) break;

    const rawName = readCString(header, 0, 100);
    const size = parseOctal(header, 124, 136);
    const typeFlag = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    const prefix = readCString(header, 345, 500);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuf.length) {
      throw new Error('归档文件截断或已损坏');
    }
    const content = Buffer.from(tarBuf.subarray(dataStart, dataEnd));
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (typeFlag === 'L') {
      if (content.length > MAX_LONG_NAME_BYTES) {
        throw new Error('归档长文件名超过安全上限');
      }
      pendingLongName = readCString(content, 0, content.length);
      continue;
    }

    let fullName = pendingLongName !== null ? pendingLongName : (prefix ? `${prefix}/${rawName}` : rawName);
    pendingLongName = null;

    // 跳过 GNU pax header / 目录 / 符号链接
    if (typeFlag === 'x' || typeFlag === 'g' || typeFlag === '5' || typeFlag === '2' || typeFlag === '1') {
      continue;
    }
    if (typeFlag !== '0' && typeFlag !== '7') continue;

    // 检查剥离前的原始路径是否含 ..
    const origParts = fullName.replace(/\\/g, '/').split('/');
    if (origParts.includes('..')) {
      throw new Error(`归档包含路径穿越条目: ${fullName}`);
    }

    const stripped = stripTopLevelDir(fullName);
    if (!stripped) continue;
    const safeRel = assertSafeRelPath(stripped);
    if (isProtectedRelPath(safeRel)) continue;
    if (files.size >= MAX_ARCHIVE_ENTRIES && !files.has(safeRel)) {
      throw new Error('更新包文件数量超过安全上限');
    }
    if (files.has(safeRel))throw new Error('更新包包含重复路径');
    files.set(safeRel, content);
  }
  return files;
}

export function validateExtractedTree(filesMap) {
  for (const req of REQUIRED_FILES) {
    if (!filesMap.has(req)) {
      throw new Error(`更新包缺少核心文件: ${req}`);
    }
  }
  const wasm = filesMap.get('graph_kernel.wasm');
  if (!wasm || wasm.length < 4096) {
    throw new Error(`WASM 内核体积异常 (${wasm ? wasm.length : 0} bytes)`);
  }
  if (!wasm.subarray(0, 4).equals(WASM_MAGIC)) {
    throw new Error('WASM 内核魔数校验失败（非有效 WebAssembly 文件）');
  }
  const html = filesMap.get('index.html');
  if (!html || html.length < 500 || !/<!doctype html/i.test(html.toString('utf8'))) {
    throw new Error('index.html 内容校验失败');
  }
  const manifest=JSON.parse(filesMap.get('version.json').toString('utf8'));
  if(!/^\d+\.\d+\.\d+$/.test(manifest.version||'')||!manifest.files) throw new Error('缺少可校验的发布清单');
  for(const file of REQUIRED_FILES){
    if(file==='version.json') continue;
    const content=filesMap.get(file);
    if(!content?.length || manifest.files[file]!==sourceHash(file,content)) throw new Error('更新文件与版本清单不一致: '+file);
  }
  for (const [file,pin] of Object.entries(manifest.files)) {
    if (!filesMap.has(file)||sourceHash(file,filesMap.get(file))!==pin)throw new Error('更新文件缺少或校验失败: '+file);
  }
  return manifest;
}

export function cleanupOldTempFiles(rootDir = DEFAULT_WEB_ROOT) {
  const stack = [rootDir];
  const now = Date.now();
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === 'data') continue;
        stack.push(full);
      } else if (/\.new\.\d+(?:\.[a-f0-9]+)?$/.test(ent.name)) {
        try {
          const st = fs.statSync(full);
          if (now - st.mtimeMs > 10 * 60 * 1000) fs.unlinkSync(full);
        } catch {}
      }
    }
  }
}

function assertNoSymlinkChain(rootResolved, rel) {
  const parts = rel.split('/');
  let cur = rootResolved;
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) {
        throw new Error(`拒绝覆盖符号链接路径: ${rel}`);
      }
    } catch (err) {
      if (err?.code === 'ENOENT') break;
      throw err;
    }
  }
}

// The journal and its backups are retained until the whole transaction, including
// installed_version.json, has been verified. Never discard a failed restore.
const bytesHash = buf => crypto.createHash('sha256').update(buf).digest('hex');
export function sourceHash(rel,buf) {
  const normalized=/\.(?:m?js|cjs|html|json|css|py|md|cmd)$/.test(rel) ?
    Buffer.from(buf.toString('utf8').replace(/\r\n/g,'\n'),'utf8') : buf;
  return bytesHash(normalized);
}
const journalPath=root=>path.join(root,'data','install-journal.json');
function fileHash(file){
  try{
    const st=fs.lstatSync(file);
    if(!st.isFile()||st.isSymbolicLink()) throw new Error('更新目标必须是普通文件');
    return bytesHash(fs.readFileSync(file));
  } catch(err){if(err.code==='ENOENT')return null;throw err;}
}

function resolveEntry(root,entry,tx){
  if(!/^[a-f0-9]{32}$/.test(tx))throw new Error('更新记录不完整');
  const rel=entry.rel==='data/installed_version.json'?entry.rel:assertSafeRelPath(entry.rel);
  if(rel!=='data/installed_version.json' && isProtectedRelPath(rel))throw new Error('更新记录指向受保护目录');
  assertNoSymlinkChain(root,rel);
  const dest=path.resolve(root,rel);
  const relative=path.relative(root,dest);
  if(!relative || relative.startsWith('..') || path.isAbsolute(relative))throw new Error('无效更新目标');
  return {dest,backup:dest+'.bak.'+tx};
}

function finishJournal(root,journal) {
  const items=journal.entries.map(e=>({...e,...resolveEntry(root,e,journal.tx)}));
  if(journal.phase!=='committed'){
    let first;
    for (const item of [...items].reverse()) {
      try {
        const current=fileHash(item.dest);
        if(current===item.old)continue;
        if(current!==item.next)throw new Error('文件在更新期间另有修改');
        if(item.old===null) fs.rmSync(item.dest,{force:true});
        else {
          if(fileHash(item.backup)!==item.old)throw new Error('更新备份不完整');
          fs.renameSync(item.backup,item.dest);
        }
        if(fileHash(item.dest)!==item.old)throw new Error('回退校验失败');
      } catch(err){ first ||= err; }
    }
    if(first)throw new Error('还原尚未完成，备份已保留。请关闭占用文件后重试',{cause:first});
  }
  for(const item of items) {
    const expected=journal.phase==='committed'?item.next:item.old;
    if(fileHash(item.dest)!==expected)throw new Error('安装结果发生变化，保留现场');
  }
  for(const item of items)fs.rmSync(item.backup,{force:true});
  fs.unlinkSync(journalPath(root));
}

function recoverLocked(root){
  const file=journalPath(root);
  if(!fs.existsSync(file))return false;
  const state=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!Array.isArray(state.entries)||!['writing','committed'].includes(state.phase))throw new Error('安装清单不完整');
  finishJournal(root,state);
  return true;
}
export function recoverPendingInstall(rootDir=DEFAULT_WEB_ROOT) {
  const root=path.resolve(rootDir);
  if(!fs.existsSync(journalPath(root)))return false;
  return withStoreLock(path.join(root,'data'),'install',()=>recoverLocked(root));
}

export function applyArchiveToRoot(targzBuffer,targetRoot,meta={}) {
  const files=parseTarBuffer(zlib.gunzipSync(targzBuffer,{maxOutputLength:128*1024*1024}));
  const manifest=validateExtractedTree(files);
  if(meta.version && meta.version!==manifest.version)throw new Error('下载版本与检查结果不一致');
  if(meta.manifestHash && bytesHash(Buffer.from(JSON.stringify(manifest)))!==meta.manifestHash)throw new Error('下载清单与检查结果不一致');
  const root=path.resolve(targetRoot);
  return withStoreLock(path.join(root,'data'),'install',()=>{
    recoverLocked(root);
    const prev=readJsonSafe(getPaths(root).versionFile);
    if(prev?.version && compareSemver(manifest.version,prev.version)<0)throw new Error('不自动覆盖较新的本地版本');
    const tx=crypto.randomBytes(16).toString('hex');
    const entries=[];
    const payloads=new Map();
    // Only release files are updated. Unknown local files and runtime data survive.
    for(const [rel,buf] of files) {
      if(isProtectedRelPath(rel) || (rel!=='version.json' && !Object.hasOwn(manifest.files,rel)))continue;
      const {dest}=resolveEntry(root,{rel},tx);
      const old=fileHash(dest);
      const next=bytesHash(buf);
      if(old===next)continue;
      entries.push({rel,old,next});
      payloads.set(rel,buf);
    }
    // Stage new dependencies before code which imports them. Keep a standalone
    // recovery entry available until the final manifest is committed.
    const order=x=>x.rel==='version.json'?5:x.rel==='server/store_io.mjs'?0:
      x.rel==='server/auto_update.mjs'?1:x.old===null?2:/\/(mcp|report)_server\.mjs$/.test(x.rel)?4:3;
    entries.sort((a,b)=>order(a)-order(b));
    const version=manifest.version;
    const info=Buffer.from(JSON.stringify({sha:meta.sha||null,version,message:meta.message||'',updatedAt:new Date().toISOString()},null,2));
    const control='data/installed_version.json';
    entries.push({rel:control,old:fileHash(getPaths(root).installedFile),next:bytesHash(info)});
    payloads.set(control,info);
    const journal={phase:'writing',tx,entries};
    atomicFile(journalPath(root),JSON.stringify(journal));
    try {
      for(const entry of entries) {
        const {dest,backup}=resolveEntry(root,entry,tx);
        if(fileHash(dest)!==entry.old)throw new Error('文件在更新期间改变');
        if(entry.old!==null){
          fs.copyFileSync(dest,backup,fs.constants.COPYFILE_EXCL);
          if(fileHash(backup)!==entry.old)throw new Error('无法验证备份');
        }
        atomicFile(dest,payloads.get(entry.rel));
        if(fileHash(dest)!==entry.next)throw new Error('无法验证已安装文件');
      }
      atomicFile(journalPath(root),JSON.stringify({...journal,phase:'committed'}));
    } catch(err){
      recoverLocked(root);
      throw err;
    }
    finishJournal(root,{...journal,phase:'committed'});
    return {written:entries.length-1,version,sha:meta.sha||null};
  });
}


function findGitExecutable() {
  const candidates = process.platform === 'win32'
    ? [
        'git',
        'C:\\Program Files\\Git\\cmd\\git.exe',
        'C:\\Program Files (x86)\\Git\\cmd\\git.exe'
      ]
    : ['git'];
  for (const cmd of candidates) {
    if (cmd.includes('\\') && !fs.existsSync(cmd)) continue;
    try {
      execFileSync(cmd, ['--version'], { stdio: 'ignore', timeout: 4000 });
      return cmd;
    } catch {}
  }
  return null;
}

function getGitInfo(rootDir) {
  const gitDir = path.join(rootDir, '.git');
  if (!fs.existsSync(gitDir)) return { hasGitDir: false, gitAvailable: false, gitBin: null, sha: null, dirty: false };
  const gitBin = findGitExecutable();
  if (!gitBin) return { hasGitDir: true, gitAvailable: false, gitBin: null, sha: null, dirty: false };
  try {
    const sha = execFileSync(gitBin, ['-C', rootDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
    const porcelain = execFileSync(gitBin, ['-C', rootDir, 'status', '--porcelain'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
    return { hasGitDir: true, gitAvailable: true, gitBin, sha: sha || null, dirty: Boolean(porcelain) };
  } catch {
    return { hasGitDir: true, gitAvailable: false, gitBin: null, sha: null, dirty: false };
  }
}

async function fetchJsonWithTimeout(url, headers = {}, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'xuzhiyan-web-updater', 'Accept': 'application/vnd.github+json', ...headers },
      signal: ctrl.signal
    });
    if (res.status === 304) return { notModified: true, status: 304, headers: res.headers, data: null };
    if (!res.ok) return { notModified: false, status: res.status, headers: res.headers, data: null, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { notModified: false, status: res.status, headers: res.headers, data };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBufferWithTimeout(url, timeoutMs = 60000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'xuzhiyan-web-updater' },
      signal: ctrl.signal,
      redirect: 'follow'
    });
    if (!res.ok) throw new Error(`下载更新包失败: HTTP ${res.status}`);
    if (String(url).startsWith('https://') && res.url && !String(res.url).startsWith('https://')) {
      throw new Error('更新包下载拒绝非加密重定向');
    }
    const cl = Number(res.headers.get('content-length') || 0);
    if (cl > MAX_ARCHIVE_BYTES) throw new Error('更新包超过体积上限');
    const ab = await res.arrayBuffer();
    if (ab.byteLength > MAX_ARCHIVE_BYTES) throw new Error('更新包超过体积上限');
    return Buffer.from(ab);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkForUpdate(opts = {}) {
  const rootDir = opts.rootDir || DEFAULT_WEB_ROOT;
  const repo = String(opts.repo || process.env.XZY_UPDATE_REPO || DEFAULT_UPDATE_REPO).trim();
  const branch = String(opts.branch || process.env.XZY_UPDATE_BRANCH || DEFAULT_UPDATE_BRANCH).trim();
  assertValidRepoBranch(repo, branch);
  const apiBase = String(opts.apiBase || 'https://api.github.com').replace(/\/+$/, '');
  const rawBase = String(opts.rawBase || 'https://raw.githubusercontent.com').replace(/\/+$/, '');
  const allowCache = opts.allowCache !== false;

  const { cacheFile, installedFile, versionFile } = getPaths(rootDir);
  const found = readJsonSafe(cacheFile);
  const cached=found?.repo===repo && found?.branch===branch ? found : null;
  const now = Date.now();
  const localVerObj = readJsonSafe(versionFile) || {};
  const localVersion = String(localVerObj.version || '1.0.0');
  const installed = readJsonSafe(installedFile) || {};
  const git = getGitInfo(rootDir);
  const localSha = git.sha || installed.sha || null;
  if(allowCache && cached && cached.localVersion===localVersion && cached.localSha===localSha &&
     typeof cached.checkedAt==='number' && now>=cached.checkedAt && now-cached.checkedAt<UPDATE_CHECK_TTL_MS) {
    return {...cached,fromCache:true};
  }

  try {
    const headers = {};
    if (cached && cached.etag && cached.repo === repo && cached.branch === branch) {
      headers['If-None-Match'] = cached.etag;
    }
    const resp = await fetchJsonWithTimeout(`${apiBase}/repos/${repo}/commits/${branch}`, headers, 8000);
    let remoteSha = cached?.remoteSha || null;
    let remoteMessage = cached?.remoteMessage || '';
    let etag = cached?.etag || null;

    if (!resp.notModified) {
      if (resp.error || !resp.data?.sha) {
        return { ok: false, error: resp.error || '未获取到远端版本信息', localVersion, localSha, repo, branch };
      }
      remoteSha = String(resp.data.sha);
      remoteMessage = String(resp.data.commit?.message || '').split(/\r?\n/)[0].slice(0, 120);
      etag = resp.headers.get('etag') || null;
    }

    if(!/^[a-f0-9]{40}$/i.test(remoteSha||''))throw new Error('缺少有效的远端提交');
    let remoteVersion=cached?.remoteVersion||null;
    let manifestHash=cached?.manifestHash||null;
    if (!resp.notModified) {
      let gotVersion = false;
      try {
        const vr = await fetchJsonWithTimeout(`${rawBase}/${repo}/${remoteSha}/version.json`, {}, 6000);
        if (vr.data?.version) {
          remoteVersion = String(vr.data.version);
          manifestHash=bytesHash(Buffer.from(JSON.stringify(vr.data)));
          gotVersion = true;
        }
      } catch {}
      // raw CDN 偶发 503 时的 GitHub Contents API 兜底
      if (!gotVersion) {
        try {
          const cr = await fetchJsonWithTimeout(`${apiBase}/repos/${repo}/contents/version.json?ref=${remoteSha}`, {}, 6000);
          if (cr.data?.content) {
            const parsed = JSON.parse(Buffer.from(cr.data.content, 'base64').toString('utf8'));
            if (parsed?.version) {
              remoteVersion=String(parsed.version);
              manifestHash=bytesHash(Buffer.from(JSON.stringify(parsed)));
              gotVersion=true;
            }
          }
        } catch {}
      }
      if (!gotVersion) throw new Error('无法核对远端发布清单');
    }

    let upToDate = false;
    let hasUpdate = false;
    const direction=compareSemver(remoteVersion,localVersion);
    upToDate=direction<0 || (localSha ? remoteSha===localSha : direction===0);
    hasUpdate=!upToDate;
    const result = {
      ok: true,
      repo,
      branch,
      checkedAt: now,
      etag,
      localVersion,
      remoteVersion,
      localSha, manifestHash,
      remoteSha,
      remoteMessage,
      hasUpdate,
      upToDate,
      mode: git.hasGitDir ? 'git' : 'archive',
      dirty: git.dirty
    };
    writeJsonAtomic(cacheFile, result);
    return { ...result, fromCache: false };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || String(err),
      localVersion,
      localSha,
      repo,
      branch
    };
  }
}

export async function performUpdate(opts = {}) {
  const rootDir = opts.rootDir || DEFAULT_WEB_ROOT;
  const repo = String(opts.repo || process.env.XZY_UPDATE_REPO || DEFAULT_UPDATE_REPO).trim();
  const branch = String(opts.branch || process.env.XZY_UPDATE_BRANCH || DEFAULT_UPDATE_BRANCH).trim();
  assertValidRepoBranch(repo, branch);
  const codeloadBase = String(opts.codeloadBase || 'https://codeload.github.com').replace(/\/+$/, '');
  const { dataDir, cacheFile, statusFile } = getPaths(rootDir);

  const lock = tryAcquireUpdateLock(dataDir, AUTO_UPDATE_LOCK_TTL_MS);
  if (!lock.ok) {
    return { ok: false, status: 'locked', message: '已有更新任务正在进行中' };
  }

  try {
    recoverPendingInstall(rootDir);
    cleanupOldTempFiles(rootDir);
    const check = await checkForUpdate({ ...opts, rootDir, repo, branch, allowCache: opts.allowCache === true });
    if (!check.ok) {
      const fail = { ok: false, status: 'check_failed', error: check.error, at: new Date().toISOString() };
      writeJsonAtomic(statusFile, fail);
      return fail;
    }
    if (!opts.force && check.upToDate) {
      const same = {
        ok: true,
        status: 'up_to_date',
        version: check.localVersion,
        sha: check.remoteSha,
        at: new Date().toISOString()
      };
      writeJsonAtomic(statusFile, same);
      return same;
    }

    const git = getGitInfo(rootDir);
    if (git.hasGitDir) {
      if (!git.gitAvailable) {
        const skip = {
          ok: false,
          status: 'git_unavailable',
          message: '当前为 Git 仓库目录但未找到 git 命令，已跳过自动覆盖',
          at: new Date().toISOString()
        };
        writeJsonAtomic(statusFile, skip);
        return skip;
      }
      if (git.dirty) {
        const skip = {
          ok: true,
          status: 'skipped_dirty',
          message: '检测到本地有未提交修改，已跳过自动更新以保护你的改动',
          at: new Date().toISOString()
        };
        writeJsonAtomic(statusFile, skip);
        return skip;
      }
      try {
        execFileSync(git.gitBin, ['-C', rootDir, 'fetch', 'origin', branch], { stdio: 'ignore', timeout: 45000 });
        const pinned=check.remoteSha;
        const blobs=new Map(REQUIRED_FILES.map(name=>[name,execFileSync(git.gitBin,['-C',rootDir,'show',pinned+':'+name],
          {stdio:['ignore','pipe','ignore'],timeout:10000,maxBuffer:16*1024*1024})]));
        const manifest=validateExtractedTree(blobs);
        const fresh=getGitInfo(rootDir);
        if (manifest.version!==check.remoteVersion || compareSemver(manifest.version,check.localVersion)<0 ||
            fresh.sha!==check.localSha || fresh.dirty || (check.manifestHash && bytesHash(Buffer.from(JSON.stringify(manifest)))!==check.manifestHash)) throw new Error('更新目标发生变化');
        execFileSync(git.gitBin,['-C',rootDir,'merge','--ff-only',pinned],{stdio:'ignore',timeout:45000});
        const newSha = execFileSync(git.gitBin, ['-C', rootDir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if(newSha!==pinned)throw new Error('更新后提交未对齐');
        const verObj = readJsonSafe(getPaths(rootDir).versionFile) || {};
        try { fs.unlinkSync(cacheFile); } catch {}
        const done = {
          ok: true,
          status: 'updated',
          mode: 'git',
          version: verObj.version || check.remoteVersion,
          sha: newSha,
          message: check.remoteMessage,
          at: new Date().toISOString()
        };
        writeJsonAtomic(statusFile, done);
        return done;
      } catch (err) {
        const fail = {
          ok: false,
          status: 'git_pull_failed',
          error: err?.message || String(err),
          at: new Date().toISOString()
        };
        writeJsonAtomic(statusFile, fail);
        return fail;
      }
    }

    // ZIP 解压用户：拉取 GitHub tarball 并做完整性校验与原子热替换
    const archiveUrl = `${codeloadBase}/${repo}/tar.gz/${check.remoteSha}`;
    const buf = await fetchBufferWithTimeout(archiveUrl, 60000);
    const applied = applyArchiveToRoot(buf, rootDir, {
      sha: check.remoteSha, manifestHash:check.manifestHash,
      version: check.remoteVersion,
      message: check.remoteMessage
    });
    try { fs.unlinkSync(cacheFile); } catch {}
    const done = {
      ok: true,
      status: 'updated',
      mode: 'archive',
      version: applied.version,
      sha: check.remoteSha,
      written: applied.written,
      message: check.remoteMessage,
      at: new Date().toISOString()
    };
    writeJsonAtomic(statusFile, done);
    return done;
  } catch (err) {
    const fail = {
      ok: false,
      status: 'update_failed',
      error: err?.message || String(err),
      at: new Date().toISOString()
    };
    writeJsonAtomic(statusFile, fail);
    return fail;
  } finally {
    lock.release();
  }
}

export function readUpdateStatus(rootDir = DEFAULT_WEB_ROOT) {
  const { cacheFile, installedFile, statusFile, versionFile } = getPaths(rootDir);
  const verObj = readJsonSafe(versionFile) || {};
  const cached = readJsonSafe(cacheFile);
  const installed = readJsonSafe(installedFile);
  const last = readJsonSafe(statusFile);
  return {
    disabled: isAutoUpdateDisabled(),
    localVersion: verObj.version || '1.0.0',
    installedSha: installed?.sha || cached?.localSha || null,
    remoteSha: cached?.remoteSha || null,
    hasUpdate: Boolean(cached?.hasUpdate),
    lastCheckedAt: cached?.checkedAt ? new Date(cached.checkedAt).toISOString() : null,
    lastStatus: last?.status || null,
    lastUpdatedAt: last?.at || installed?.updatedAt || null
  };
}

/**
 * 零阻塞后台静默更新调度（供 report_server / mcp_server 启动时调用）
 * 1 小时缓存命中且已最新时，0 网络请求、0 子进程开销。
 */
export function scheduleBackgroundAutoUpdate(opts = {}) {
  const rootDir = opts.rootDir || DEFAULT_WEB_ROOT;
  if (isAutoUpdateDisabled()) return false;

  const { cacheFile, lockFile } = getPaths(rootDir);
  try {
    const st = fs.statSync(lockFile);
    if (Date.now() - st.mtimeMs <= AUTO_UPDATE_LOCK_TTL_MS) return false;
  } catch {}

  const cached = readJsonSafe(cacheFile);
  if (cached?.repo===(opts.repo||process.env.XZY_UPDATE_REPO||DEFAULT_UPDATE_REPO) &&
      cached.branch===(opts.branch||process.env.XZY_UPDATE_BRANCH||DEFAULT_UPDATE_BRANCH) &&
      cached.localVersion===readJsonSafe(getPaths(rootDir).versionFile)?.version &&
      typeof cached.checkedAt==='number' && Date.now()>=cached.checkedAt && Date.now()-cached.checkedAt<UPDATE_CHECK_TTL_MS && cached.upToDate) {
    return false;
  }

  try {
    const child = spawn(process.execPath, [__filename, '--bg-sync'], {
      cwd: rootDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env }
    });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--recover')) {
    console.log(recoverPendingInstall()?'已恢复上次安装':'没有待恢复的安装');
    return;
  }
  const isBg = args.includes('--bg-sync');
  const isCheck = args.includes('--check');
  const isJson = args.includes('--json');

  if (isBg) {
    if (isAutoUpdateDisabled()) return;
    await performUpdate({ allowCache: true });
    return;
  }

  if (isCheck) {
    const res = await checkForUpdate({ allowCache: false });
    if (isJson) {
      console.log(JSON.stringify(res, null, 2));
    } else if (!res.ok) {
      console.error(`检查更新失败：${res.error}`);
      process.exitCode = 1;
    } else if (res.upToDate) {
      console.log(`已是最新版本：v${res.localVersion} (${String(res.remoteSha || '').slice(0, 7)})`);
    } else {
      console.log(`发现新版本：v${res.localVersion} → v${res.remoteVersion} (${String(res.localSha || 'unknown').slice(0, 7)} → ${String(res.remoteSha || '').slice(0, 7)})`);
      if (res.remoteMessage) console.log(`更新说明：${res.remoteMessage}`);
      console.log('运行 node server/auto_update.mjs 即可校验并更新到最新版。');
    }
    return;
  }

  const res = await performUpdate({ allowCache: false, force: args.includes('--force') });
  if (isJson) {
    console.log(JSON.stringify(res, null, 2));
  } else if (res.status === 'up_to_date') {
    console.log(`已是最新版本：v${res.version} (${String(res.sha || '').slice(0, 7)})`);
  } else if (res.status === 'updated') {
    console.log(`已更新到最新版：v${res.version} (${String(res.sha || '').slice(0, 7)})`);
    console.log('请重启正在运行的本地服务以生效。');
  } else if (res.status === 'skipped_dirty') {
    console.log(res.message);
  } else {
    console.error(`更新未完成（${res.status}）：${res.error || res.message || '未知错误'}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runCli().catch(err => {
    if (!process.argv.includes('--bg-sync')) {
      console.error('自动更新异常:', err?.message || err);
      process.exitCode = 1;
    }
  });
}
