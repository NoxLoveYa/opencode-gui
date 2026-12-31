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
