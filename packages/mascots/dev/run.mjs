import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runInBrowser } from '../bake/headless.mjs';

const here = import.meta.dirname;
const [mode = 'compare', out = path.join(here, 'out'), mockup = path.join(here, '../../../../mascot-chat-mockup')] = process.argv.slice(2);
if (!['compare', 'acts', 'measure'].includes(mode)) {
  console.error('Usage: node dev/run.mjs compare|acts|measure [output folder] [mockup folder]');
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
  alias: mode !== 'measure' ? [{ find: '@mockup', replacement: path.resolve(mockup) }] : [],
  receive(name, body) {
    if (name === 'memory') return browserMemory();
    writeFileSync(path.join(target, name), body);
    console.log(path.join(target, name));
  },
});
