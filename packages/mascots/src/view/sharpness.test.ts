import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createPace } from './pace';
import { createSharpness } from './sharpness';

const COMPANION = [540, 1340] as const;
const { requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout } = globalThis;
const real = { requestAnimationFrame, cancelAnimationFrame, setTimeout, clearTimeout };

let now = 0;
let serial = 0;
let free = 0;
let refresh = 1000 / 60;
let frames = new Map<number, (at: number) => void>();
let timers = new Map<number, { at: number; run: () => void }>();

beforeEach(() => {
  now = 1000;
  free = 0;
  frames = new Map();
  timers = new Map();
  spyOn(performance, 'now').mockImplementation(() => now);
  Object.assign(globalThis, {
    requestAnimationFrame(callback: (at: number) => void) {
      frames.set(++serial, callback);
      return serial;
    },
    cancelAnimationFrame: (id: number) => void frames.delete(id),
    setTimeout(run: () => void, ms: number) {
      timers.set(++serial, { at: now + ms, run });
      return serial;
    },
    clearTimeout: (id: number) => void timers.delete(id),
  });
});

afterEach(() => {
  Object.assign(globalThis, real);
  spyOn(performance, 'now').mockRestore();
});

function watch(hertz: number, { display = 1, lively = true } = {}) {
  refresh = 1000 / hertz;
  const sharpness = createSharpness();
  const spared: string[] = [];
  let cost = 2;
  const pace = createPace((seconds, late, behind) => {
    free = now + cost;
    const spare = sharpness.spare({ seconds, late, behind }, display, ...COMPANION);
    if (spare) spared.push(spare);
  });
  pace.run(true);
  return {
    spared,
    restart() {
      pace.run(false);
      pace.run(true);
    },
    ratio: () => sharpness.ratio(display, ...COMPANION),
    run(seconds: number, frameCost: number) {
      cost = frameCost;
      const end = now + seconds * 1000;
      while (now < end) {
        if (lively) pace.lively(500);
        const vsync = (Math.floor(Math.max(now, free) / refresh + 1e-6) + 1) * refresh;
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (next && next[1].at <= vsync) {
          now = Math.max(now, next[1].at);
          timers.delete(next[0]);
          next[1].run();
          continue;
        }
        now = vsync;
        const due = [...frames.values()];
        frames.clear();
        for (const callback of due) callback(now);
      }
    },
  };
}

describe('how densely she is drawn', () => {
  test('a low-density display is drawn at twice as many pixels each way, within the pixel limit, and a dense one as before', () => {
    const sharpness = createSharpness();
    expect(sharpness.ratio(1, ...COMPANION)).toBe(2);
    expect(sharpness.ratio(1.25, ...COMPANION)).toBe(2);
    expect(sharpness.ratio(2, ...COMPANION)).toBe(2);
    expect(sharpness.ratio(3, ...COMPANION)).toBe(2);
    expect(sharpness.ratio(1, 2200, 1340)).toBeCloseTo(Math.sqrt(5.2e6 / (2200 * 1340)), 5);
    expect(sharpness.ratio(2, 2200, 1340)).toBeCloseTo(Math.sqrt(5.2e6 / (2200 * 1340)), 5);
  });

  test('a graphics card that is steadily too slow gets the display ratio once, then a lighter world, and stays there', () => {
    const slow = watch(60);
    slow.run(2, 2);
    slow.run(10, 30);
    expect(slow.spared[0]).toBe('sharpness');
    expect(slow.spared.filter((spare) => spare === 'sharpness')).toHaveLength(1);
    slow.run(10, 2);
    expect(slow.ratio()).toBe(1);
  });

  test('a display that keeps up is never given up on', () => {
    for (const [hertz, lively] of [[60, true], [60, false], [144, true], [240, true], [240, false], [50, false], [75, false]] as const) {
      const smooth = watch(hertz, { lively });
      smooth.run(10, 2);
      expect({ hertz, lively, spared: smooth.spared }).toEqual({ hertz, lively, spared: [] });
    }
  });

  function drive() {
    const sharpness = createSharpness();
    return (count: number, { slow = true, swapping = false, seconds = 1 / 16 } = {}) => {
      const spared: string[] = [];
      for (let i = 0; i < count; i++) {
        const spare = sharpness.spare({ seconds, late: slow, behind: slow, swapping }, 1, ...COMPANION);
        if (spare) spared.push(spare);
      }
      return spared;
    };
  }

  test('1.25 s of slow frames from a load or a swap are not counted, and what was counted stays', () => {
    const frames = drive();
    expect(frames(45)).toEqual([]);
    expect(frames(20, { swapping: true })).toEqual([]);
    expect(frames(1)).toEqual(['sharpness']);
  });

  test('a load that stays slow is counted once that is used up', () => {
    const frames = drive();
    expect(frames(65, { swapping: true })).toEqual([]);
    expect(frames(1, { swapping: true })).toEqual(['sharpness']);
  });

  test('swap after swap on a slow card does not put it off', () => {
    const frames = drive();
    const spared = Array.from({ length: 6 }, () => [...frames(10, { swapping: true }), ...frames(10)]).flat();
    expect(spared[0]).toBe('sharpness');
  });

  test('frames on time give a later swap its 1.25 s again', () => {
    const frames = drive();
    frames(20, { swapping: true });
    frames(20, { slow: false });
    expect(frames(45)).toEqual([]);
    expect(frames(20, { swapping: true })).toEqual([]);
  });

  test('a late frame longer than what was left of the 1.25 s leaves no debt', () => {
    const frames = drive();
    frames(12, { swapping: true, seconds: 0.1 });
    frames(1, { swapping: true, seconds: 0.19 });
    frames(20, { slow: false });
    expect(frames(45)).toEqual([]);
    expect(frames(20, { swapping: true })).toEqual([]);
    expect(frames(1)).toEqual(['sharpness']);
  });

  test('frames that all take 200 ms or more count too', () => {
    const slow = watch(60);
    slow.run(2, 2);
    slow.run(5, 210);
    expect(slow.spared[0]).toBe('sharpness');
  });

  test('a stall or two and the first frame after a pause do not count', () => {
    const smooth = watch(60);
    smooth.run(2, 2);
    for (let i = 0; i < 100; i++) {
      smooth.run(0.5, 300);
      smooth.run(0.5, 2);
    }
    for (let i = 0; i < 100; i++) {
      smooth.restart();
      smooth.run(0.01, 2);
    }
    expect(smooth.spared).toEqual([]);
  });

  test('a dense display keeps the pace it had: steady slowness leaves it alone', () => {
    const dense = watch(60, { display: 2 });
    dense.run(2, 2);
    dense.run(10, 30);
    expect(dense.spared).toEqual([]);
  });
});
