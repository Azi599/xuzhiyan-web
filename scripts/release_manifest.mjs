// Run in a clean candidate before packaging. Does not enumerate data directories.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import { REQUIRED_FILES, sourceHash, validateExtractedTree } from '../server/auto_update.mjs';
import { atomicFile } from '../server/store_io.mjs';
import { SERVER_INFO } from '../server/mcp_core.mjs';
import { ENGINE_META } from '../server/cognition_engine.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = new Map(REQUIRED_FILES.map(k=>[k,fs.readFileSync(path.join(root,k))]));
const manifest=JSON.parse(files.get('version.json'));
if (manifest.version!==SERVER_INFO.version || manifest.version!==ENGINE_META.version) throw new Error('运行版本不一致');
if(process.argv.includes('--write')){
  manifest.files=Object.fromEntries([...files].filter(([k])=>k!=='version.json').map(([k,buf])=>[k,sourceHash(k,buf)]));
  const text=JSON.stringify(manifest,null,2)+'\n';
  files.set('version.json',Buffer.from(text));
  validateExtractedTree(files);
  atomicFile(path.join(root,'version.json'),text);
}
validateExtractedTree(files);
console.log('Release manifest OK', manifest.version, files.size);
