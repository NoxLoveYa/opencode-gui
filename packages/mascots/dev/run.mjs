import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runInBrowser } from '../bake/headless.mjs';
import { findSource } from '../bake/source.mjs';

const here = import.meta.dirname;
const [mode = 'compare', out = path.join(here, 'out'), other] = process.argv.slice(2);
const ALIAS = {
  compare: () => [{ find: '@source', replacement: findSource(other) }],
  acts: () => [{ find: '@mockup', replacement: path.resolve(other ?? path.join(here, '../../../../mascot-chat-mockup')) }],
  faces: () => [],
  measure: () => [],
};
if (!Object.hasOwn(ALIAS, mode)) {
  console.error('Usage: node dev/run.mjs compare|acts|faces|measure [output folder] [source folder for compare, mockup folder for acts]');
  process.exit(1);
}
const target = path.resolve(out);
mkdirSync(target, { recursive: true });

function browserMemory() {
  const [shell, script] = process.platform === 'win32'
    ? ['powershell', "(Get-CimInstance Win32_Process | ? { $_.CommandLine -match '--user-data-dir=[^ ]*mascots-' } | Measure-Object WorkingSetSize -Sum).Sum / 1MB"]
    : ['sh', "ps -axo rss=,command= | awk '/--user-data-dir=[^ ]*mascots-/ && !/awk/ {s+=$1} END {print s/1024}'"];
  return String(Number(execFileSync(shell, ['-c', script]).toString().trim()));
}

await runInBrowser({
  root: path.join(here, mode),
  alias: ALIAS[mode](),
  receive(name, body) {
    if (name === 'memory') return browserMemory();
    writeFileSync(path.join(target, name), body);
    console.log(path.join(target, name));
  },
});