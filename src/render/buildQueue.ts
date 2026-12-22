/** Runs heavy model builds one after another; `spread` leaves a rendered frame between two of them so a spawn wave cannot freeze the match. */
export interface BuildQueue {
  spread: boolean;
  add<T>(job: () => Promise<T>): Promise<T>;
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    // A hidden page gets no animation frames: the timer keeps the queue moving.
    const timer = setTimeout(resolve, 100);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      });
    }
  });

export function createBuildQueue(): BuildQueue {
  let tail: Promise<unknown> = Promise.resolve();
  const queue: BuildQueue = {
    spread: false,
    add<T>(job: () => Promise<T>): Promise<T> {
      const run = tail.then(job);
      tail = run
        .catch(() => undefined)
        .then(() => (queue.spread ? nextFrame() : undefined));
      return run;
    },
  };
  return queue;
}
