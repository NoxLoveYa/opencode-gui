export const QUIET_REPORT_LIMIT_MS = 10 * 60_000;

export const interimNotes = new Set();
globalThis[Symbol.for('openchamber.subagent.interim')] = interimNotes;

export const takeInterimNote = (sessionID) => interimNotes.delete(sessionID);

export const reportsNow = (sessionID, blocking) => !blocking.some((item) => item.kind === 'inbox' && item.sessionID === sessionID);

export const waitsQuietly = ({ declared, waiting, report, parent }) => declared && Boolean(waiting?.length)
  && report.status === 'completed' && !parent?.parentID && parent?.metadata?.openchamber?.kind === 'operator-child';

const delay = (Effect, ms) => Effect.callback((resume) => {
  const timer = setTimeout(() => resume(Effect.void), ms);
  timer.unref?.();
  return Effect.sync(() => clearTimeout(timer));
});

const ownerOf = (work) => (work.kind === 'subagent' ? work.parentSessionID : work.sessionID);

const anyWithin = (Effect, store, sessionIDs, rootID) => Effect.gen(function* () {
  for (const sessionID of sessionIDs) {
    const seen = new Set();
    for (let current = sessionID; current && !seen.has(current); current = (yield* store.get(current))?.parentID) {
      if (current === rootID) return true;
      seen.add(current);
    }
  }
  return false;
});

export const wakeAtLimit = (Effect, { report, deps }) => {
  const { childSessionID, parentSessionID } = report.recovery;
  return delay(Effect, QUIET_REPORT_LIMIT_MS).pipe(
    Effect.andThen(Effect.all([
      Effect.suspend(() => deps.inbox.list(parentSessionID)),
      Effect.suspend(() => deps.jobs.runningBackground),
      Effect.suspend(() => deps.draining),
    ])),
    Effect.flatMap(([unread, running, draining]) => (unread.some((item) => item.id === report.notificationID)
      ? anyWithin(Effect, deps.store, [...draining, ...running.map(ownerOf)], childSessionID)
      : Effect.succeed(false))),
    Effect.flatMap((stillWaits) => (stillWaits ? Effect.andThen(deps.ring(parentSessionID), deps.poke(parentSessionID)) : Effect.void)),
    Effect.interruptible,
    Effect.ignoreCause({ log: 'Warn', message: 'Waking the parent for a held subagent note failed' }),
    Effect.forkDetach,
  );
};
