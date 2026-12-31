// One job at a time, in the order asked. A job given up while it waits leaves the queue at once.
export function createSerialQueue() {
  const waiting: Array<() => void> = [];
  let running = false;
  const next = () => {
    running = false;
    waiting.shift()?.();
  };
  return <T>(job: () => Promise<T>, signal?: AbortSignal): Promise<T> => new Promise<T>((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener('abort', leave);
      running = true;
      void new Promise<T>((begin) => begin(job())).then(resolve, reject).finally(next);
    };
    const leave = () => {
      waiting.splice(waiting.indexOf(start), 1);
      reject(signal?.reason);
    };
    if (signal?.aborted) return reject(signal.reason);
    if (!running) return start();
    signal?.addEventListener('abort', leave, { once: true });
    waiting.push(start);
  });
}
