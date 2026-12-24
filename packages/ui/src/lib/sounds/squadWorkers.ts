type SquadCheck = (sessionId: string) => boolean;
let check: SquadCheck = () => false;

export const setSquadWorkerChecker = (next: SquadCheck): void => {
  check = next;
};

export const isSquadWorker = (sessionId: string): boolean => check(sessionId);
