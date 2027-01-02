import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { packageDir, webRoot } from '../scripts/prepare-opencode-server.mjs';
import { QUIET_REPORT_MODULE, quietReportModulePath, rewriteSubagentReport } from '../scripts/quiet-subagent-report-plugin.mjs';
import { interimNotes, QUIET_REPORT_LIMIT_MS } from './quiet-subagent-report.mjs';

const coreDir = packageDir('@opencode/core', packageDir('@opencode/server', webRoot));
const patched = new Set();
registerHooks({
  resolve: (specifier, context, nextResolve) => (specifier === QUIET_REPORT_MODULE
    ? { url: pathToFileURL(quietReportModulePath).href, shortCircuit: true }
    : nextResolve(specifier, context)),
  load: (url, context, nextLoad) => {
    const result = nextLoad(url, context);
    if (!url.includes('/core/dist/chunks/')) return result;
    const source = rewriteSubagentReport(String(result.source));
    if (source === undefined) return result;
    patched.add(url);
    return { ...result, source, shortCircuit: true };
  },
});
const load = (...file) => import(pathToFileURL(fs.realpathSync(path.join(coreDir, ...file))).href);
const { make } = await load('dist', 'session', 'execution', 'subagent-report.js');
const { Effect } = await import(pathToFileURL(path.join(packageDir('effect', coreDir), 'dist', 'index.js')).href);

const shell = { id: 'job_1', recovery: { kind: 'shell', sessionID: 'child', shellID: 'sh_1', command: 'sleep 90' } };
const worker = { id: 'parent', metadata: { openchamber: { kind: 'operator-child', parentID: 'lead' } } };
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

const openCode = ({ parent = worker, work = [shell] } = {}) => {
  const state = { admitted: [], woken: [], held: false, work, pending: [], running: work.map((job) => job.recovery) };
  const sessions = { parent, child: { id: 'child', parentID: 'parent', agent: 'General', title: 'Build' } };
  const done = (value) => Effect.succeed(value);
  const note = (list, value) => Effect.sync(() => { list.push(value); });
  const report = make({
    store: {
      get: (id) => done(sessions[id]),
      release: () => Effect.void,
      turnFinalAssistantsAfter: () => done([{ type: 'assistant', content: [{ type: 'text', text: 'Result' }] }]),
    },
    jobs: {
      get: () => done(undefined),
      start: () => Effect.sync(() => { state.held = true; }),
      awaitHeld: () => Effect.void,
      subagentAfterSeq: () => done(undefined),
      prepareSubagentReport: () => done({ mode: 'none' }),
      recordSubagentReport: () => Effect.void,
      completeBackground: () => Effect.void,
      unacknowledgedBackground: Effect.sync(() => state.work),
      runningBackground: Effect.sync(() => state.running),
    },
    inbox: {
      admit: (input) => note(state.admitted, input),
      list: () => Effect.sync(() => state.admitted.map(({ id }) => ({ id }))),
    },
    pending: () => Effect.sync(() => state.pending),
    poke: (id) => note(state.woken, `poke ${id}`),
    ring: (id) => note(state.woken, `ring ${id}`),
    draining: done(new Set()),
    active: done(new Set()),
    isActive: () => done(false),
  });
  const idle = async () => {
    await Effect.runPromise(Effect.gen(function* () {
      const settlement = yield* report.prepare('child', { type: 'succeeded' });
      yield* settlement.commit();
      yield* settlement.deliver;
    }));
    await settle();
  };
  return { state, idle };
};

const passDeadline = async (t) => {
  t.mock.timers.tick(QUIET_REPORT_LIMIT_MS - 1);
  await settle();
  await settle();
};

const reachLimit = async (t) => {
  t.mock.timers.tick(1);
  await settle();
  await settle();
};

test('the installed OpenCode is patched in one place', () => {
  assert.equal(patched.size, 1);
});

test('a final result reaches the parent at once while work the subagent started still runs', async () => {
  for (const parent of [worker, { id: 'parent' }]) {
    const { state, idle } = openCode({ parent });
    await idle();
    assert.deepEqual(state.admitted.map(({ wake }) => wake), [true]);
    assert.match(state.admitted[0].item.payload.text, /Result/);
    assert.deepEqual(state.woken, ['poke parent']);
    assert.equal(state.held, false);
  }
});

test('a declared interim note waits unread and wakes the parent at the deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state, idle } = openCode();
  interimNotes.add('child');
  await idle();
  assert.deepEqual(state.admitted.map(({ wake }) => wake), [false]);
  await passDeadline(t);
  assert.deepEqual(state.woken, []);
  await reachLimit(t);
  assert.deepEqual(state.woken, ['ring parent', 'poke parent']);
});

test('the deadline leaves alone a parent whose note was read and work that was stopped', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const change of [(state) => { state.admitted.length = 0; }, (state) => { state.running = []; }]) {
    const { state, idle } = openCode();
    interimNotes.add('child');
    await idle();
    change(state);
    await passDeadline(t);
    await reachLimit(t);
    assert.deepEqual(state.woken, []);
  }
});

test('a declared note with nothing left running, and one under any other parent, wakes the parent at once', async () => {
  for (const setup of [
    { work: [] },
    { parent: { id: 'parent' } },
    { parent: { id: 'parent', metadata: { openchamber: { kind: 'workflow-agent', parentID: 'lead' } } } },
    { parent: { ...worker, parentID: 'root' } },
  ]) {
    const { state, idle } = openCode(setup);
    interimNotes.add('child');
    await idle();
    assert.deepEqual(state.admitted.map(({ wake }) => wake), [true], JSON.stringify(setup));
  }
});

test('a subagent with input of its own still to run reports after it, and its declaration does not carry over', async () => {
  const { state, idle } = openCode();
  state.pending = [{ sessionID: 'child', type: 'synthetic', delivery: 'steer' }];
  interimNotes.add('child');
  await idle();
  assert.deepEqual(state.admitted, []);
  assert.equal(state.held, true);
  state.pending = [];
  await idle();
  assert.deepEqual(state.admitted.map(({ wake }) => wake), [true]);
});
