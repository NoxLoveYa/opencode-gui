let time = 1000;
let frame = 0;
let state = 1;
let serial = 0;
let step = 1000 / 60;
let still = false;
const queue = new Map();

Math.random = () => {
  if (still) return 0.5;
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
performance.now = () => time;
window.requestAnimationFrame = (callback) => {
  queue.set(++serial, callback);
  return serial;
};
window.cancelAnimationFrame = (id) => queue.delete(id);

export function steady(on) {
  still = on;
}

export function restart(next = 1000 / 60) {
  frame = 0;
  step = next;
}

export function pump(frames, each) {
  for (let i = 0; i < frames; i++) {
    time += step;
    state = ++frame * 2654435761;
    each?.(i);
    const due = [...queue.values()];
    queue.clear();
    for (const callback of due) callback(time);
  }
}
