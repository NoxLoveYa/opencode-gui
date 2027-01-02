import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

const STARTING = 503;
const HELD_NOTES = `SELECT note.id, note.session_id AS sessionID FROM session_inbox AS note
  JOIN session_v2 AS session ON session.id = note.session_id
  WHERE session.time_archived IS NULL AND session.revert IS NULL
    AND json_extract(note.payload, '$.metadata.openchamberQuiet') = 1`;

const withDatabase = (database, readOnly, use) => {
  const db = new DatabaseSync(database, { readOnly, timeout: 5_000 });
  try {
    return use(db);
  } finally {
    db.close();
  }
};

const heldNotes = (database) => withDatabase(database, true, (db) => db.prepare(HELD_NOTES).all());

const stillHeld = (database, id) => withDatabase(database, true, (db) => db.prepare(`${HELD_NOTES} AND note.id = ?`).get(id) !== undefined);

const recordWake = (database, id) => withDatabase(database, false, (db) => {
  db.prepare("UPDATE session_inbox SET payload = json_remove(payload, '$.metadata.openchamberQuiet') WHERE id = ?").run(id);
});

export const wakeHeldNotes = async ({ database, url, password, signal, retryMs = 1_000, noteMs = 10_000 }) => {
  const base = url.replace('//0.0.0.0:', '//127.0.0.1:').replace('//[::]:', '//[::1]:');
  const call = async (route, init, limit = signal) => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${base}${route}`, { ...init, signal: limit, headers: {
        authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`, 'content-type': 'application/json' } });
      await response.body?.cancel();
      if (response.status !== STARTING || attempt >= 120) return response;
      await delay(retryMs, undefined, { signal: limit });
    }
  };
  if (!(await call('/api/session?limit=1')).ok) return;
  for (const { id, sessionID } of heldNotes(database)) {
    try {
      if (!stillHeld(database, id)) continue;
      const limit = AbortSignal.any([signal, AbortSignal.timeout(noteMs)]);
      let response;
      for (const delivery of ['queue', 'steer']) {
        response = await call(`/api/session/${sessionID}/inbox/${id}`, { method: 'PATCH', body: JSON.stringify({ delivery }) }, limit);
      }
      if (response.ok) recordWake(database, id);
    } catch (error) {
      signal.throwIfAborted();
      console.warn(`Waking session ${sessionID} for its unread subagent note failed`, error);
    }
  }
};
