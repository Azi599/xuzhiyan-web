// Local files only. Every writer in a data directory must use the same protocol.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const waitCell = new Int32Array(new SharedArrayBuffer(4));
const busy = e => ['EPERM', 'EACCES', 'EBUSY'].includes(e?.code);
export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  if (pid === process.pid) return true;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code !== 'ESRCH'; } // An unreadable live process is not a dead owner.
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const s = fs.lstatSync(dir);
  if (s.isSymbolicLink() || !s.isDirectory()) throw new Error('存储目录不可用');
}

export function problem(message, httpStatus = 409, code = -32009) {
  return Object.assign(new Error(message), { httpStatus, code });
}

export function syncParent(dir) {
  if (process.platform === 'win32') return;
  let fd;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch (e) {
    if (!['ENOTSUP', 'EINVAL', 'EISDIR', 'EBADF'].includes(e.code)) throw e;
  } finally {
    if (fd != null) fs.closeSync(fd);
  }
}

export function atomicFile(file, data) {
  const dir = path.dirname(file);
  ensureDir(dir);
  const temp = path.join(dir, '.' + path.basename(file) + '.' + randomUUID() + '.tmp');
  let fd, created = false, saved = false;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    created = true;
    fs.writeFileSync(fd, data, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    for (let i = 0; ; i++) {
      try { fs.renameSync(temp, file); break; }
      catch (e) { if (!busy(e) || i >= 4) throw e; Atomics.wait(waitCell, 0, 0, 12 * (i + 1)); }
    }
    saved = true;
    syncParent(dir);
  } finally {
    if (fd != null) fs.closeSync(fd);
    if (created && !saved) fs.rmSync(temp, { force: true });
  }
}

// No network work inside a transaction. A unique child name prevents a stale
// contender from removing a successor's lock when two processes recover together.
export function withStoreLock(root, name, fn) {
  const base = path.join(root, '.locks');
  ensureDir(base);
  const dir = path.join(base, name + '.lock');
  const mine = path.join(dir, process.pid + '-' + randomUUID());
  const until = process.hrtime.bigint() + 5000000000n;
  for (;;) {
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
      try { fs.writeFileSync(mine, '', { flag: 'wx', mode: 0o600 }); }
      catch (e) { try { fs.rmdirSync(dir); } catch {} throw e; }
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = fs.lstatSync(dir);
        if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('无法确认存储锁');
        const names = fs.readdirSync(dir);
        const m = names.length === 1 && /^(\d+)-[a-f0-9-]+$/.exec(names[0]);
        if (m && !processAlive(Number(m[1]))) {
          fs.unlinkSync(path.join(dir, names[0]));
          fs.rmdirSync(dir);
          continue;
        }
        if (!names.length && Date.now() - st.mtimeMs > 30000) fs.rmdirSync(dir);
      } catch (err) {
        if (!busy(err) && !['ENOENT','ENOTEMPTY','EEXIST'].includes(err.code)) throw err;
      }
      if (process.hrtime.bigint() >= until) throw problem('正在保存，请稍后重试', 503, -32029);
      Atomics.wait(waitCell, 0, 0, 8);
    }
  }
  try { return fn(); }
  finally {
    fs.unlinkSync(mine);
    try { fs.rmdirSync(dir); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
}

export function operationKey(id) {
  if (id == null) return '';
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw problem('操作编号无效', 400, -32602);
  return fingerprint(id);
}
export function checkOperation(operations, key, digest) {
  if (!key) return null;
  const old = operations?.find(x => x.key === key);
  if (old && old.digest !== digest) throw problem('这次操作与已保存的内容不一致，请刷新后再试');
  return old || null;
}
export function auditFailure(event, err) {
  const code = String(err?.code || '');
  console.warn('[xzy]',event,/^(?:E[A-Z_]{1,32}|-\d{4,6})$/.test(code) ? code : 'error');
}
