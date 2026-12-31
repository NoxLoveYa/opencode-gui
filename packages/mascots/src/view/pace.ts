const FULL = 1000 / 60;
const SLOWEST_FULL = 1000 / 49;
const CALM = 1000 / 30;
const LATE = 1.26;
const LEAST_WAIT = 4;

function fullSkip(period: number) {
  const nearest = Math.round(FULL / period);
  return nearest * period > SLOWEST_FULL ? nearest - 1 : nearest;
}

export function createPace(draw: (seconds: number, late: boolean, behind: boolean) => void) {
  let period = FULL;
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let previous = 0;
  let drawn = 0;
  let skip = 1;
  let livelyUntil = 0;

  function ask() {
    timer = undefined;
    asked = requestAnimationFrame(frame);
  }

  function measure(now: number) {
    const gap = now - previous;
    if (previous > 0 && gap > 0) period += (gap - period) * (gap < period ? 0.25 : 0.05);
    previous = now;
  }

  function frame(now: number) {
    measure(now);
    const lively = now < livelyUntil;
    skip = Math.max(1, lively ? fullSkip(period) : Math.round(CALM / period));
    const gap = now - drawn;
    if (drawn > 0 && gap < (skip - 0.5) * period) {
      ask();
      return;
    }
    const following = drawn > 0;
    const seconds = following ? gap / 1000 : 0.016;
    drawn = now;
    draw(seconds, following && gap > skip * period * LATE, following && gap > Math.min(skip * period, lively ? FULL : CALM) * LATE);
    if (running) next(now);
  }

  function next(now: number) {
    const wait = (skip - 2.5) * period - (performance.now() - now);
    if (wait < LEAST_WAIT) {
      ask();
      return;
    }
    previous = 0;
    timer = setTimeout(ask, wait);
  }

  function rest() {
    clearTimeout(timer);
    timer = undefined;
    cancelAnimationFrame(asked);
  }

  return {
    run(on: boolean) {
      if (on === running) return;
      running = on;
      rest();
      previous = 0;
      drawn = 0;
      if (on) ask();
    },
    lively(ms: number) {
      livelyUntil = Math.max(livelyUntil, performance.now() + ms);
      if (timer === undefined) return;
      clearTimeout(timer);
      ask();
    },
  };
}
