import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadSqliteOpener } from '../message-search/sqlite.js';
import { create, projection } from '../pools/queue.js';
import { createPoolStore } from '../pools/store.js';
import { createLeadJournal } from '../session-lead/journal.js';
import { openWatchStore } from '../watch/store.js';
import { openOrchestrator } from './database.js';

let directory;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'orchestrator-')); });
afterEach(() => rmSync(directory, { force: true, recursive: true }));

it('keeps all three services in one file and closes their connections independently', () => {
  const journal = createLeadJournal(directory, Error);
  const pools = createPoolStore(directory);
  const watch = openWatchStore(directory, Date.now);
  try {
    journal.add('owner', { topic: 'Schedule', decision: 'Wait', reason: 'Review' }, 1);
    watch.replace('owner', 'watch', { mode: 'immediate' });
    const pool = create('owner', directory, { goal: 'Inspect', approvedModels: ['provider/model'] });
    pools.transaction(save => save(pool));
    journal.close();
    expect(watch.subscriptions('owner')).toHaveLength(1);
    expect(pools.active()[0].poolId).toBe(pool.poolId);
    expect(journal.page('owner').decisions[0].decision).toBe('Wait');
  } finally {
    journal.close();
    pools.close();
    watch.close();
  }
  expect(readdirSync(directory).filter(name => !name.startsWith('openchamber.sqlite-'))).toEqual(['openchamber.sqlite']);
});

it('rolls back failed imports, keeps the event cursor and never replays retained stores', () => {
  const open = loadSqliteOpener();
  mkdirSync(join(directory, 'watch'));
  const watch = open(join(directory, 'watch/watch.sqlite'));
  watch.exec(`
    CREATE TABLE subscriptions(owner,id,due,payload);
    CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,owner,id,watch,child,deferred,pending,batch,payload);
    CREATE TABLE deliveries(id,owner,payload);
    INSERT INTO deliveries VALUES('pending','owner','{}');
    INSERT INTO events(seq) VALUES(100);
    DELETE FROM events;
  `);
  watch.close();
  const path = join(directory, 'pools.sqlite');
  writeFileSync(path, 'invalid database');
  expect(() => openOrchestrator(directory)).toThrow();
  const failed = open(join(directory, 'openchamber.sqlite'));
  expect(failed.get('PRAGMA user_version').user_version).toBe(0);
  expect(failed.all('SELECT name FROM sqlite_master')).toEqual([]);
  failed.close();
  rmSync(path);
  const old = open(path);
  const pool = create('owner', directory, { goal: 'Inspect', approvedModels: ['provider/model'] });
  pool.knowledge.push({ source: 'owner', text: 'Keep this fact' });
  old.exec('CREATE TABLE pools(id,owner,active,body,summary)');
  old.run('INSERT INTO pools VALUES(?,?,?,?,?)', [pool.poolId, pool.owner, 1, JSON.stringify(pool), JSON.stringify(projection(pool))]);
  old.close();
  const db = openOrchestrator(directory);
  try {
    expect(db.get('SELECT body FROM pool_facts').body).toBe('Keep this fact');
    expect(db.get('SELECT id FROM watch_deliveries').id).toBe('pending');
    db.run("INSERT INTO watch_events(payload) VALUES('{}')");
    expect(db.get('SELECT seq FROM watch_events').seq).toBe(101);
    db.run('DELETE FROM watch_deliveries');
  } finally {
    db.close();
  }
  const reopened = openWatchStore(directory, Date.now);
  expect(reopened.hasDelivery('pending')).toBe(false);
  reopened.close();
  const original = open(join(directory, 'watch/watch.sqlite'));
  expect(original.get('SELECT id FROM deliveries').id).toBe('pending');
  original.close();
});

const versionNine = () => {
  const journal = createLeadJournal(directory, Error);
  journal.add('owner', { topic: 'Schedule', decision: 'Wait', reason: 'Review' }, 1);
  journal.close();
  const old = loadSqliteOpener()(join(directory, 'openchamber.sqlite'));
  old.exec('DROP TABLE board_marks; PRAGMA user_version=9');
  old.close();
};
const contents = (name) => {
  const db = loadSqliteOpener()(join(directory, name));
  try {
    return {
      version: db.get('PRAGMA user_version').user_version,
      marks: db.all("SELECT name FROM sqlite_master WHERE name='board_marks'").length,
      decisions: db.all('SELECT * FROM lead_decisions'),
    };
  } finally {
    db.close();
  }
};
const snapshots = () => readdirSync(directory).filter(name => name.includes('backup')).sort();

it('keeps the old version with its rows, including those still in the WAL, and never overwrites it', () => {
  versionNine();
  const writer = loadSqliteOpener()(join(directory, 'openchamber.sqlite'));
  writer.exec("PRAGMA wal_autocheckpoint=0; UPDATE lead_decisions SET id='from-wal'");
  const before = contents('openchamber.sqlite');
  openOrchestrator(directory).close();
  openOrchestrator(directory).close();
  writer.close();
  expect(snapshots()).toEqual(['openchamber.v9-backup.sqlite']);
  expect(contents('openchamber.v9-backup.sqlite')).toEqual(before);
  expect(before).toMatchObject({ version: 9, marks: 0, decisions: [{ id: 'from-wal' }] });
  expect(statSync(join(directory, snapshots()[0])).mode).toBe(statSync(join(directory, 'openchamber.sqlite')).mode);

  for (const suffix of ['', '-wal', '-shm']) rmSync(join(directory, `openchamber.sqlite${suffix}`), { force: true });
  copyFileSync(join(directory, 'openchamber.v9-backup.sqlite'), join(directory, 'openchamber.sqlite'));
  openOrchestrator(directory).close();
  expect(snapshots()).toEqual(['openchamber.v9-backup.sqlite']);

  copyFileSync(join(directory, 'openchamber.v9-backup.sqlite'), join(directory, 'openchamber.sqlite'));
  const again = loadSqliteOpener()(join(directory, 'openchamber.sqlite'));
  again.exec("UPDATE lead_decisions SET id='after-downgrade'");
  again.close();
  openOrchestrator(directory).close();
  expect(snapshots()).toEqual(['openchamber.v9-backup-2.sqlite', 'openchamber.v9-backup.sqlite']);
  expect(contents('openchamber.v9-backup.sqlite')).toEqual(before);
  expect(contents('openchamber.v9-backup-2.sqlite').decisions).toMatchObject([{ id: 'after-downgrade' }]);
});

it('compares a large snapshot to its last page', () => {
  versionNine();
  const fill = (last) => {
    const body = new Uint8Array(3_000_000);
    body[body.length - 1] = last;
    const db = loadSqliteOpener()(join(directory, 'openchamber.sqlite'));
    db.exec('CREATE TABLE IF NOT EXISTS filler(id PRIMARY KEY, body BLOB)');
    db.run('INSERT OR REPLACE INTO filler VALUES(1,?)', [body]);
    db.close();
  };
  fill(0);
  openOrchestrator(directory).close();
  copyFileSync(join(directory, 'openchamber.v9-backup.sqlite'), join(directory, 'openchamber.sqlite'));
  fill(1);
  openOrchestrator(directory).close();
  expect(snapshots()).toEqual(['openchamber.v9-backup-2.sqlite', 'openchamber.v9-backup.sqlite']);
});

it('upgrades beside a snapshot too large to read whole', () => {
  versionNine();
  const large = join(directory, 'openchamber.v9-backup.sqlite');
  writeFileSync(large, '');
  truncateSync(large, 2 ** 31 + 1);
  openOrchestrator(directory).close();
  expect(snapshots()).toEqual(['openchamber.v9-backup-2.sqlite', 'openchamber.v9-backup.sqlite']);
});

it('does not upgrade when the snapshot cannot be written', () => {
  versionNine();
  const before = contents('openchamber.sqlite');
  mkdirSync(join(directory, 'openchamber.v9-backup.sqlite.tmp', 'blocked'), { recursive: true });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(() => openOrchestrator(directory)).toThrow('was not upgraded');
  expect(log).toHaveBeenCalledWith(expect.stringContaining('is unchanged'));
  log.mockRestore();
  expect(contents('openchamber.sqlite')).toEqual(before);
});

it('writes no snapshot for a fresh database', () => {
  openOrchestrator(directory).close();
  expect(snapshots()).toEqual([]);
});

it.each([9, 10, 13])('opens a version %i file, keeps its records and marks, and creates no table of a removed feature', (version) => {
  const journal = createLeadJournal(directory, Error);
  journal.add('owner', { topic: 'Schedule', decision: 'Wait', reason: 'Review' }, 1);
  journal.close();
  const old = loadSqliteOpener()(join(directory, 'openchamber.sqlite'));
  if (version < 11) old.exec('DROP TABLE board_marks');
  if (version === 13) old.exec("CREATE TABLE area_maps(id TEXT); INSERT INTO area_maps VALUES('left over')");
  old.exec(`PRAGMA user_version=${version}`);
  old.close();
  const upgraded = createLeadJournal(directory, Error);
  try {
    const db = upgraded.database();
    expect(db.get('PRAGMA user_version').user_version).toBe(13);
    expect(upgraded.page('owner').decisions[0].decision).toBe('Wait');
    expect(db.all("SELECT name FROM sqlite_master WHERE name GLOB 'budget_*' OR name GLOB 'landing_*' OR name GLOB 'area_*'").length).toBe(version === 13 ? 1 : 0);
    db.run("INSERT INTO board_marks VALUES('owner','ses_a',1,1)");
    upgraded.remove('owner');
    expect(db.all('SELECT * FROM board_marks')).toEqual([]);
  } finally {
    upgraded.close();
  }
});
