import type { Pool } from './contracts.js';

type Message = Pool['messages'][number];

const PEER_WAKE_LIMIT = 6;

export const wakes = (message: Pick<Message, 'peer'>) => !message.peer?.quiet;

export function peerWake({ log, mine, theirs, owed, needsAction }: {
  log: Message[]; mine: Message[]; theirs: Message[]; owed: boolean; needsAction: boolean;
}) {
  const count = Math.min(mine.length, theirs.length);
  const capped = count >= PEER_WAKE_LIMIT;
  const spent = mine.some(m => !m.peer?.incoming && m.peer?.forced) && theirs.some(m => m.peer?.incoming && m.peer.forced);
  const first = log.findLastIndex(m => !m.peer?.incoming && m.peer?.forced && !m.peer.leadReceipt);
  const escalated = log.slice(first + 1).some(m => !m.peer?.incoming && m.peer?.forced);
  const forced = capped && needsAction && !spent;
  return {
    count,
    forced,
    toLead: capped && needsAction && spent && !escalated,
    quiet: capped && !forced && !owed,
    urgent: needsAction && (!capped || forced),
  };
}
