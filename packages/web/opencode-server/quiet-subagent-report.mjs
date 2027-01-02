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

const ownersOf = (childSessionID, waiting) => new Set([childSessionID, ...waiting.flatMap((item) => (item.kind === 'job'
  ? [ownerOf(item.recovery), item.recovery.childSessionID]
  : [item.sessionID]))]);

export const wakeAtLimit = (Effect, { report, waiting, deps }) => {
  const { childSessionID, parentSessionID } = report.recovery;
  const owners = ownersOf(childSessionID, waiting);
  return delay(Effect, QUIET_REPORT_LIMIT_MS).pipe(
    Effect.andThen(Effect.all([
      Effect.suspend(() => deps.inbox.list(parentSessionID)),
      Effect.suspend(() => deps.jobs.runningBackground),
      Effect.suspend(() => deps.draining),
    ])),
    Effect.flatMap(([unread, running, draining]) => {
      const stillWaits = unread.some((item) => item.id === report.notificationID)
        && (draining.has(childSessionID) || running.some((work) => owners.has(ownerOf(work))));
      return stillWaits ? Effect.andThen(deps.ring(parentSessionID), deps.poke(parentSessionID)) : Effect.void;
    }),
    Effect.interruptible,
    Effect.ignoreCause({ log: 'Warn', message: 'Waking the parent for a held subagent note failed' }),
    Effect.forkDetach,
  );
};
