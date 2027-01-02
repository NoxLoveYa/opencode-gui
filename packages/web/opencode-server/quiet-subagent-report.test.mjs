import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { packageDir, webRoot } from '../scripts/prepare-opencode-server.mjs';
import { QUIET_REPORT_MODULE, quietReportModulePath, rewriteSubagentReport } from '../scripts/quiet-subagent-report-plugin.mjs';
import { interimNotes, QUIET_REPORT_LIMIT_MS } from './quiet-subagent-report.mjs';
import { wakeHeldNotes } from './quiet-note-wake.mjs';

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
  const state = { admitted: [], woken: [], held: false, work, pending: [], running: work.map((job) => job.recovery), active: new Set() };
  const sessions = { parent, child: { id: 'child', parentID: 'parent', agent: 'General', title: 'Build' }, grandchild: { id: 'grandchild', parentID: 'child' }, other: { id: 'other' } };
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
    draining: Effect.sync(() => state.active),
    active: Effect.sync(() => state.active),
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

test('the deadline counts everything under the subagent, with or without a job row', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const grandchildShell = { kind: 'shell', sessionID: 'grandchild', shellID: 'sh_2', command: 'sleep 900' };
  for (const [change, woken] of [
    [(state) => { state.running = []; state.active.add('grandchild'); }, ['ring parent', 'poke parent']],
    [(state) => { state.running = [grandchildShell]; }, ['ring parent', 'poke parent']],
    [(state) => { state.running = []; state.active.add('other'); }, []],
  ]) {
    const { state, idle } = openCode();
    interimNotes.add('child');
    await idle();
    change(state);
    await passDeadline(t);
    await reachLimit(t);
    assert.deepEqual(state.woken, woken);
  }
});

test('a server start wakes the parents whose held note is still unread, and no others', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-held-note-'));
  const database = path.join(directory, 'opencode.db');
  const db = new DatabaseSync(database);
  db.exec('CREATE TABLE session_v2 (id TEXT PRIMARY KEY, time_archived INTEGER, revert TEXT)');
  db.exec('CREATE TABLE session_inbox (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, payload TEXT NOT NULL)');
  for (const [session, declared, archived] of [['held', true, null], ['sent', false, null], ['archived', true, 1]]) {
    const { state, idle } = openCode();
    if (declared) interimNotes.add('child');
    await idle();
    db.prepare('INSERT INTO session_v2 (id, time_archived) VALUES (?, ?)').run(session, archived);
    db.prepare('INSERT INTO session_inbox VALUES (?, ?, ?)').run(`msg_${session}`, session, JSON.stringify(state.admitted[0].item.payload));
  }
  db.close();
  const calls = [];
  let starting = true;
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      if (starting) { starting = false; response.writeHead(503).end(); return; }
      if (request.method === 'PATCH') calls.push(`${request.url} ${JSON.parse(body).delivery}`);
      response.writeHead(request.method === 'PATCH' ? 204 : 200).end();
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  await wakeHeldNotes({ database, url: `http://127.0.0.1:${server.address().port}`, password: 'secret', retryMs: 1, signal: AbortSignal.timeout(10_000) });
  assert.deepEqual(calls, ['/api/session/held/inbox/msg_held queue', '/api/session/held/inbox/msg_held steer']);
});

test('a held note wakes its parent once, and a wake that hangs holds up no other parent', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-held-note-'));
  const database = path.join(directory, 'opencode.db');
  const db = new DatabaseSync(database);
  db.exec('CREATE TABLE session_v2 (id TEXT PRIMARY KEY, time_archived INTEGER, revert TEXT)');
  db.exec('CREATE TABLE session_inbox (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, payload TEXT NOT NULL)');
  for (const session of ['a_stuck', 'b_stopped', 'c_archived', 'd_deleted']) {
    db.prepare('INSERT INTO session_v2 (id) VALUES (?)').run(session);
    db.prepare('INSERT INTO session_inbox VALUES (?, ?, ?)').run(`msg_${session}`, session, JSON.stringify({ text: 'note', metadata: { openchamberQuiet: true } }));
  }
  const calls = [];
  let hanging = true;
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      if (request.method !== 'PATCH') { response.writeHead(200).end(); return; }
      const session = request.url.split('/')[3];
      calls.push(`${session} ${JSON.parse(body).delivery}`);
      if (hanging && session === 'a_stuck') {
        db.exec("UPDATE session_v2 SET time_archived = 1 WHERE id = 'c_archived'; DELETE FROM session_v2 WHERE id = 'd_deleted'");
        return;
      }
      response.writeHead(204).end();
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const start = async () => {
    calls.length = 0;
    await wakeHeldNotes({ database, url: `http://127.0.0.1:${server.address().port}`, password: 'secret', noteMs: 500, signal: AbortSignal.timeout(10_000) });
    return calls;
  };

  assert.deepEqual(await start(), ['a_stuck queue', 'b_stopped queue', 'b_stopped steer']);
  hanging = false;
  assert.deepEqual(await start(), ['a_stuck queue', 'a_stuck steer']);
  assert.deepEqual(await start(), []);
});
