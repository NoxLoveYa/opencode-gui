import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const DELIVER = 'const deliverReport = Effect.fnUntraced(';
const SETTLE = 'const settleHeldReport = ';
const PREPARE = 'const prepare = Effect.fnUntraced(';

export const QUIET_REPORT_MODULE = 'openchamber:quiet-subagent-report';
export const quietReportModulePath = fileURLToPath(new URL('../opencode-server/quiet-subagent-report.mjs', import.meta.url));

const rewriteSection = (section, replacements) => replacements.reduce((text, [original, next]) => {
  if (text.split(original).length !== 2) throw new Error(`Cannot find the OpenCode subagent report decision: ${original}`);
  return text.replace(original, () => next);
}, section);

export const rewriteSubagentReport = (code) => {
  const deliver = code.indexOf(DELIVER);
  if (deliver === -1) return undefined;
  const settle = code.indexOf(SETTLE, deliver);
  const prepare = code.indexOf(PREPARE, settle);
  if (settle === -1 || prepare === -1) throw new Error('Cannot find the OpenCode subagent report decision');
  const delivery = rewriteSection(code.slice(deliver, settle), [
    ['wake: true', 'wake: !options?.quiet'],
    ['metadata: notice.metadata', 'metadata: options?.quiet ? { ...notice.metadata, openchamberQuiet: true } : notice.metadata'],
    ['yield* deps.poke(parentID);', 'yield* options?.quiet ? __ocWakeAtLimit(Effect, { report, deps }) : deps.poke(parentID);'],
  ]);
  const decision = rewriteSection(code.slice(prepare), [
    ['const period = periods.get(sessionID);', `const declared = __ocTakeInterimNote(sessionID);
    let waiting;
    const period = periods.get(sessionID);`],
    ['if (blocking.length === 0) {', `if (blocking.length === 0 || __ocReportsNow(sessionID, blocking)) {
          if (blocking.length > 0) waiting = blocking;`],
    ['box.postCommit = { type: "deliver", report };', 'box.postCommit = { type: "deliver", report, quiet: __ocWaitsQuietly({ declared, waiting, report, parent }) ? waiting : undefined };'],
    ['return deliverReport(current.report);', 'return deliverReport(current.report, { quiet: current.quiet });'],
  ]);
  const imports = `import { reportsNow as __ocReportsNow, takeInterimNote as __ocTakeInterimNote, waitsQuietly as __ocWaitsQuietly, wakeAtLimit as __ocWakeAtLimit } from "${QUIET_REPORT_MODULE}";\n`;
  return `${imports}${code.slice(0, deliver)}${delivery}${code.slice(settle, prepare)}${decision}`;
};

export const quietSubagentReportPlugin = (rewritten) => ({
  name: 'opencode-quiet-subagent-report',
  setup(build) {
    build.onResolve({ filter: /^openchamber:quiet-subagent-report$/ }, () => ({ path: quietReportModulePath }));
    build.onLoad({ filter: /[/\\]@opencode[/\\]core[/\\]dist[/\\]chunks[/\\][^/\\]+\.js$/ }, async (args) => {
      const contents = rewriteSubagentReport(await fs.promises.readFile(args.path, 'utf8'));
      if (contents === undefined) return undefined;
      rewritten.add(args.path);
      return { loader: 'js', contents };
    });
  },
});
