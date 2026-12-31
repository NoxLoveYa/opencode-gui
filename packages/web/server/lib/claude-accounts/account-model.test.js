/**
 * The model of the two writes a Claude account has (OpenCode's selected row and the live login),
 * under every operation, pairs of them and random sequences, with each OpenCode call failed, lost,
 * hung or answered late. The invariant is in DOCUMENTATION.md:
 *
 *  1. a success is reported only while the row and the login are both on that account;
 *  2. only an explicit switch or a configured failover moves the login to another account;
 *  3. once everything has settled they agree, or the user is told as soon as Claude works again.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWorld, flush, loadPlugin, rowOf, runUntil, useVirtualTime } from './account-world.test-support.js';

const MISMATCH = 'openchamber:claude-account-mismatch';
const FAULTS = ['fail', 'lost', 'hang', 'late', 'slow'];
/** The accounts an operation may put live: the ones it was asked for, or configured, to switch to. */
const MAY_SWITCH_TO = {
  useA: ['a', 'z'],
  useB: ['b'],
  replaceB: ['b'],
  extensionC: ['c'],
  failover: ['a', 'b', 'c', 'z'],
  guard: ['a', 'b', 'c', 'z'],
};
const OPERATIONS = ['useA', 'useB', 'replaceB', 'extensionC', 'add', 'signInSame', 'signInOther', 'guard', 'failover', 'settle', 'removeA', 'restartApp', 'restartOpenCode'];
const WITH_OPENCODE_CALLS = ['useB', 'replaceB', 'extensionC', 'add', 'signInSame', 'signInOther', 'guard', 'failover', 'removeA'];
/**
 * Every second operation meets every faulted call only with CLAUDE_ACCOUNT_MODEL=full, which takes
 * about seven minutes: run it after changing how an account is switched. Otherwise these four do.
 */
const SECONDS_AGAINST_FAULTS = process.env.CLAUDE_ACCOUNT_MODEL === 'full' ? OPERATIONS : ['useB', 'failover', 'add', 'restartApp'];

let plugin;
let world;
const saved = {};

beforeAll(async () => {
  plugin = await loadPlugin();
});

beforeEach(() => {
  for (const key of ['OPENCHAMBER_AGENT_TOOL_URL', 'OPENCHAMBER_AGENT_TOOL_TOKEN']) saved[key] = process.env[key];
  process.env.OPENCHAMBER_AGENT_TOOL_URL = 'http://openchamber.test/api/openchamber/agent-tool';
  process.env.OPENCHAMBER_AGENT_TOOL_TOKEN = 'token';
  useVirtualTime();
});

afterEach(() => {
  world?.close();
  world = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** Releases what is still held, lets every deadline pass, then has a Claude session start. */
const settleWorld = async (finished) => {
  for (let round = 0; round < 3; round += 1) {
    world.openCode.releaseHeld('slow');
    world.openCode.releaseHeld('late');
    await runUntil(() => finished.every((done) => done()));
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
  }
  // OpenCode answers again: a fault on the look itself only puts the telling off to the next session.
  world.openCode.faults.clear();
  const before = world.events.length;
  await world.sessionStarts();
  await vi.advanceTimersByTimeAsync(30_000);
  await flush();
  return world.events.slice(before).some((event) => event.type === MISMATCH);
};

const violationsOf = (ran, told, finished) => {
  const found = [];
  if (!finished.every((done) => done())) found.push('stuck: an operation never finished');
  for (const claim of world.falseClaims) found.push(`false success: ${claim}`);
  const allowed = new Set(['a', ...ran.flatMap((name) => MAY_SWITCH_TO[name] ?? [])]);
  for (const account of world.writes) {
    if (!allowed.has(account)) found.push(`login moved without a switch: ${account} was made live`);
  }
  if (!world.agrees() && !told) found.push(`silent disagreement: row ${world.openCode.activeId()}, login ${world.liveName()}`);
  if (world.agrees() && told) found.push(`false alarm: row ${world.openCode.activeId()}, login ${world.liveName()}`);
  return found;
};

/**
 * `second` starts the moment OpenCode receives call number `at` of the run (which `fault` hits), so
 * every await of the first meets the second operation.
 */
const runPair = async ({ first, second, at, fault, local }) => {
  world = await createWorld(plugin);
  let reached = false;
  if (at) {
    world.openCode.faults.set(at, fault);
    world.openCode.onCall.set(at, () => { reached = true; });
  }
  const unlock = local === 'lock' ? world.holdClaudeLock() : null;
  world.renameFails = local === 'write';
  const finished = [world.operations[first]()];
  await runUntil(() => reached || finished[0]());
  if (second) finished.push(world.operations[second]());
  await flush();
  world.openCode.releaseHeld('slow');
  await runUntil(() => finished.every((done) => done()));
  unlock?.();
  world.renameFails = false;
  const told = await settleWorld(finished);
  const violations = violationsOf([first, second].filter(Boolean), told, finished);
  const { calls } = world.openCode;
  world.close();
  world = null;
  return { violations, calls };
};

const report = (failures) => {
  const byKind = new Map();
  for (const { scenario, violation } of failures) {
    const kind = violation.split(':')[0];
    const entry = byKind.get(kind) ?? { count: 0, examples: [] };
    entry.count += 1;
    if (entry.examples.length < 4) entry.examples.push(`${scenario} -> ${violation}`);
    byKind.set(kind, entry);
  }
  return Object.fromEntries(byKind);
};

describe('the Claude account model', () => {
  it('holds for every operation alone and every pair, with each OpenCode call faulted', async () => {
    const failures = [];
    let scenarios = 0;
    const check = async (scenario) => {
      scenarios += 1;
      const result = await runPair(scenario);
      for (const violation of result.violations) failures.push({ scenario: JSON.stringify(scenario), violation });
      return result;
    };
    for (const first of OPERATIONS) {
      for (const second of [null, ...OPERATIONS]) {
        const clean = await check({ first, second });
        if (!WITH_OPENCODE_CALLS.includes(first) || (second && !SECONDS_AGAINST_FAULTS.includes(second))) continue;
        for (let at = 1; at <= clean.calls; at += 1) {
          for (const fault of FAULTS) await check({ first, second, at, fault });
        }
      }
      if (!WITH_OPENCODE_CALLS.includes(first)) continue;
      // A login that cannot be written: Claude Code holds its lock, or the file is busy.
      for (const local of ['lock', 'write']) {
        await check({ first, second: null, local });
        await check({ first, second: 'useB', local });
      }
    }
    console.info(`[account model] ${scenarios} scenarios`);
    expect(report(failures)).toEqual({});
  }, 900_000);

  it('holds for seeded random sequences with several faults each', async () => {
    let state = 0x5eed;
    const random = (below) => {
      state = (state + 0x6d2b79f5) | 0;
      let value = Math.imul(state ^ (state >>> 15), 1 | state);
      value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
      return ((value ^ (value >>> 14)) >>> 0) % below;
    };
    const failures = [];
    for (let run = 0; run < 400; run += 1) {
      world = await createWorld(plugin);
      for (let index = 0; index < 1 + random(4); index += 1) world.openCode.faults.set(1 + random(30), FAULTS[random(FAULTS.length)]);
      const ran = [];
      const finished = [];
      const trail = [];
      let unlock = null;
      for (let step = 0; step < 6; step += 1) {
        const name = OPERATIONS[random(OPERATIONS.length)];
        ran.push(name);
        const local = random(10);
        if (local === 0 && !unlock) unlock = world.holdClaudeLock();
        world.renameFails = local === 1;
        finished.push(world.operations[name]());
        const pace = random(4);
        trail.push(`${name}/${local}/${pace}`);
        if (pace === 0) await flush();
        else if (pace === 1) await runUntil(finished.at(-1));
        else if (pace === 2) await vi.advanceTimersByTimeAsync(random(40_000));
        if (random(3) === 0) world.openCode.releaseHeld('slow');
        if (random(5) === 0) world.openCode.releaseHeld('late');
        await flush();
      }
      await runUntil(() => finished.every((done) => done()));
      unlock?.();
      world.renameFails = false;
      const faults = [...world.openCode.faults].map(([at, fault]) => `${fault}@${at}`).join(' ');
      const told = await settleWorld(finished);
      for (const violation of violationsOf(ran, told, finished)) failures.push({ scenario: `#${run} ${trail.join(' ')} ${faults}`, violation });
      world.close();
      world = null;
    }
    expect(report(failures)).toEqual({});
  }, 900_000);
});

/** Makes OpenCode's next activation take the given fault, whoever sends it. */
const faultNextActivation = (fault) => {
  const { openCode } = world;
  const original = openCode.api.activate;
  openCode.api.activate = (id) => {
    openCode.api.activate = original;
    openCode.faults.set(openCode.calls + 1, fault);
    return original(id);
  };
};

describe('the reported failures', () => {
  it('never announces a failover whose activation OpenCode answers late, and says so when it lands', async () => {
    world = await createWorld(plugin);
    faultNextActivation('late');

    const done = world.operations.failover();
    await runUntil(done);
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(world.liveName()).toBe('a');
    world.openCode.releaseHeld('late');
    await flush();
    await runUntil(done);

    expect(world.falseClaims).toEqual([]);
    expect(world.events.filter((event) => event.type === 'openchamber:limit-failover')).toEqual([]);
    // OpenCode selected B after all. Claude still uses A, and the user hears it at once.
    expect(world.openCode.activeId()).toBe(rowOf('b'));
    expect(world.liveName()).toBe('a');
    expect(world.events.filter((event) => event.type === MISMATCH).at(-1)?.properties).toEqual({ selectedAccount: 'B', liveAccount: 'A' });
  });

  it('leaves the login and the selection alone when a second account is added and OpenCode refuses every activation', async () => {
    world = await createWorld(plugin);
    world.openCode.api.activate = () => Promise.reject(new Error('refused'));

    const done = world.operations.add();
    await runUntil(done);

    expect(world.openCode.rows).toHaveLength(4);
    expect(world.openCode.activeId()).toBe(rowOf('a'));
    expect(world.writes).toEqual([]);
    expect(world.liveName()).toBe('a');
  });

  it('never installs the new login when OpenCode selects the new row anyway, and tells the user', async () => {
    world = await createWorld(plugin);
    const { openCode } = world;
    openCode.api.create = (input) => openCode.api.external(input.label).then(() => { openCode.rows.at(-1).id = input.id; });
    openCode.api.activate = () => Promise.reject(new Error('refused'));

    const done = world.operations.add();
    await runUntil(done);
    await flush();

    expect(world.writes).toEqual([]);
    expect(world.liveName()).toBe('a');
    expect(world.events.filter((event) => event.type === MISMATCH).at(-1)?.properties).toMatchObject({ liveAccount: 'A' });
  });

  it('moves no login to a row removed just before it is selected, which OpenCode answers like a success', async () => {
    world = await createWorld(plugin);
    const { openCode } = world;
    const activate = openCode.api.activate;
    openCode.api.activate = (id) => {
      openCode.rows.splice(openCode.rows.findIndex((row) => row.id === id), 1);
      return activate(id);
    };

    const done = world.operations.useB();
    await runUntil(done);

    expect(world.writes).toEqual([]);
    expect(world.liveName()).toBe('a');
    expect(openCode.activeId()).toBe(rowOf('a'));
  });

  it('selects and signs in the first account ever added', async () => {
    world = await createWorld(plugin, { saved: [], live: null });
    world.openCode.rows.splice(0);

    const done = world.operations.add();
    await runUntil(done);

    expect(world.openCode.rows).toHaveLength(1);
    expect(world.openCode.rows[0].active).toBe(true);
    expect(world.liveName()).toBe('n');
  });

  it('does not let a directory check that never ends hold up sign-in or Use', async () => {
    world = await createWorld(plugin, { getDefaultDirectory: () => new Promise(() => {}) });

    const added = world.operations.add();
    const used = world.operations.useB();
    await runUntil(() => added() && used());

    expect(added()).toBe(true);
    expect(world.openCode.rows).toHaveLength(4);
    expect(world.liveName()).toBe('b');
  });
});
