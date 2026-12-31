/**
 * Runs one job at a time, the first at once. Speech synthesis cannot be stopped once it has started, so a job is only
 * handed over when its turn comes, and one whose caller has left by then is never run.
 */
export function createSerialQueue() {
  let last: Promise<unknown> | null = null;
  return <T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
    const run = async () => {
      signal?.throwIfAborted();
      return job();
    };
    const turn = last ? last.then(run) : run();
    const done: Promise<void> = turn.then(() => undefined, () => undefined).then(() => {
      if (last === done) last = null;
    });
    last = done;
    return turn;
  };
}
