export interface Stroke {
  x: number;
  y: number;
  z: number;
  swingX: number;
  swingZ: number;
}

const START = -0.026;
const END = 0.025;
const TOP = -0.02;
const LINE = 0.008;
const LINES = 6;
const GAP = 0.005;
const SHORTEST = 0.009;
const SPEED = 0.021;
const LETTER = 0.0016;
const RHYTHM = 25;
const HOVER = 0.016;
const { sin, cos, min, max, PI } = Math;

const varied = (n: number) => {
  const v = sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
};
const ease = (k: number) => k * k * (3 - 2 * k);

export function createWriting() {
  const at: Stroke = { x: START, y: HOVER, z: TOP, swingX: 0, swingZ: 0 };
  let from = { x: START, y: HOVER, z: TOP };
  let to = { ...from };
  let next = { x: START, z: TOP };
  let high = 0;
  let length = 0;
  let time = 0;
  let line = 0;
  let words = 0;
  let writing = false;

  const go = (x: number, y: number, z: number, seconds: number, over = 0) => {
    from = { x: at.x, y: at.y, z: at.z };
    to = { x, y, z };
    high = over;
    length = seconds;
    time = 0;
    writing = false;
  };

  const write = () => {
    const end = min(END, to.x + SHORTEST + 0.009 * varied(++words));
    go(end, 0, to.z, (end - to.x) / SPEED);
    writing = true;
  };

  const plan = () => {
    next = { x: to.x + GAP, z: to.z };
    if (next.x + SHORTEST <= END) return;
    line = (line + 1) % LINES;
    next = { x: START + 0.002 * varied(line), z: TOP + line * LINE };
  };

  const choose = (looking: boolean) => {
    const wrote = writing;
    if (wrote) plan();
    if (!looking) {
      if (to.y === 0) go(to.x + 0.006, HOVER, to.z + 0.004, 0.42);
      return;
    }
    if (to.y > 0) go(next.x, 0, next.z, 0.36);
    else if (!wrote) write();
    else if (next.z === to.z) go(next.x, 0, next.z, 0.2, 0.003);
    else go(next.x, 0, next.z, 0.62, 0.01);
  };

  return {
    at,
    moving: () => time < length,
    still() {
      writing = false;
      from = to = { x: 0, y: 0, z: 0 };
      length = time = 0;
      Object.assign(at, to, { swingX: 0, swingZ: 0 });
    },
    update(dt: number, ready: boolean, looking: boolean) {
      time += dt;
      if (!ready && to.y === 0) {
        if (writing) plan();
        go(at.x + 0.006, HOVER, at.z + 0.004, 0.14);
      }
      if (time >= length) {
        Object.assign(at, to);
        choose(ready && looking);
      }
      const k = length > 0 ? min(1, time / length) : 1;
      const e = writing ? k : ease(k);
      at.x = from.x + (to.x - from.x) * e;
      at.z = from.z + (to.z - from.z) * e;
      at.y = max(0, from.y + (to.y - from.y) * e + high * sin(PI * k) ** 2);
      const pressed = writing ? min(1, 6 * k, 6 * (1 - k)) : 0;
      const phase = time * RHYTHM;
      const tall = 0.75 + 0.45 * sin(phase * 0.37 + words * 2.1);
      at.swingX = -0.6 * LETTER * pressed * sin(phase);
      at.swingZ = LETTER * pressed * tall * (cos(phase) - 1) * 0.8;
    },
  };
}
