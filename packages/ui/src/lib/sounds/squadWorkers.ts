import { z } from 'zod';

const squadLink = z.object({ metadata: z.object({ openchamber: z.object({ poolId: z.string().min(1) }) }) });

export const isSquadWorkerRecord = (record: { metadata?: unknown } | undefined): boolean => squadLink.safeParse(record).success;

type SquadCheck = (sessionId: string) => boolean;
let check: SquadCheck = () => false;

export const setSquadWorkerChecker = (next: SquadCheck): SquadCheck => {
  const previous = check;
  check = next;
  return previous;
};

export const isSquadWorker = (sessionId: string): boolean => check(sessionId);
