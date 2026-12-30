import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { runInBrowser } from './headless.mjs';
import { findSource } from './source.mjs';

const here = import.meta.dirname;
const source = findSource(process.argv[2]);
const target = path.resolve(process.argv[3] ?? path.join(here, '../assets'));
mkdirSync(target, { recursive: true });
console.log(`baking ${source}`);

await runInBrowser({
  root: path.join(here, 'page'),
  alias: [{ find: '@source', replacement: source }],
  receive(name, body) {
    const file = gzipSync(body, { level: 9 });
    writeFileSync(path.join(target, name), file);
    console.log(`${name}: ${(file.length / 1e6).toFixed(2)} MB (${(body.length / 1e6).toFixed(2)} MB unpacked)`);
  },
});