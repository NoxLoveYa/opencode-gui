import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { runInBrowser } from './headless.mjs';

const here = import.meta.dirname;
const source = path.resolve(process.argv[2] ?? path.join(here, '../../../../mascot-chat-mockup/mascots'));
const target = path.resolve(process.argv[3] ?? path.join(here, '../assets'));
if (!existsSync(path.join(source, 'characters'))) {
  console.error(`no characters in ${source}\nUsage: bun run bake [source folder] [output folder]`);
  process.exit(1);
}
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
