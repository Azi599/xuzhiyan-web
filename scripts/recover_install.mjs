import path from 'node:path';
import fs from 'node:fs';
import { recoverPendingInstall } from '../server/auto_update.mjs';

if (process.argv.length!==3 || !path.isAbsolute(process.argv[2])) throw new Error('请指定待恢复目录的绝对路径');
const root=fs.realpathSync(process.argv[2]);
if (root===path.parse(root).root || !fs.existsSync(path.join(root,'data','install-journal.json'))) {
  throw new Error('目标不是待恢复的许知言安装目录');
}
console.log(recoverPendingInstall(root)?'已恢复上次安装':'没有待恢复的安装');
