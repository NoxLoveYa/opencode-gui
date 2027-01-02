import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';

const STARTING = 503;

const heldNotes = (database) => {
  const db = new DatabaseSync(database, { readOnly: true, timeout: 5_000 });
  try {
    return db.prepare(`SELECT note.id, note.session_id AS sessionID FROM session_inbox AS note
      JOIN session_v2 AS session ON session.id = note.session_id
      WHERE session.time_archived IS NULL AND session.revert IS NULL
        AND json_extract(note.payload, '$.metadata.openchamberQuiet') = 1`).all();
  } finally {
    db.close();
  }
};

export const wakeHeldNotes = async ({ database, url, password, signal, retryMs = 1_000 }) => {
  const base = url.replace('//0.0.0.0:', '//127.0.0.1:').replace('//[::]:', '//[::1]:');
  const call = async (route, init) => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${base}${route}`, { ...init, signal, headers: {
        authorization: `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`, 'content-type': 'application/json' } });
      await response.body?.cancel();
      if (response.status !== STARTING || attempt >= 120) return response;
      await delay(retryMs, undefined, { signal });
    }
  };
  if (!(await call('/api/session?limit=1')).ok) return;
  for (const { id, sessionID } of heldNotes(database)) {
    for (const delivery of ['queue', 'steer']) {
      await call(`/api/session/${sessionID}/inbox/${id}`, { method: 'PATCH', body: JSON.stringify({ delivery }) });
    }
  }
};
