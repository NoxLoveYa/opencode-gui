export const createAccountQueue = () => {
  let tail: Promise<unknown> = Promise.resolve();
  return <Result>(run: () => Promise<Result>, holdAfter: (result: Result) => Promise<void> | undefined = () => undefined): Promise<Result> => {
    const result = tail.then(run);
    tail = result.then(holdAfter).catch(() => {});
    return result;
  };
};

export type AccountQueue = ReturnType<typeof createAccountQueue>;
