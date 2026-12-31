import { CLOSING_TIME, FLARE_RATE, FLARE_RESPONSE, MAX_REEL, SNAP, TICK } from './constants.js';
import { quatDivide, quatMultiply, rotate } from './math.js';

const V = new Float64Array(3);
const W = new Float64Array(3);
const Q = new Float64Array(4);
const Q2 = new Float64Array(4);
const UNIT = new Float64Array([0, 0, 0, 1]);

const smooth = (t) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

export function updateSpin(state) {
  const { tick, target, model } = state;
  const h = model.hipsAnchor;
  quatDivide(Q, 0, tick.quat, h * 4, UNIT, 0);
  quatMultiply(Q2, 0, target.quat, h * 4, Q, 0);
  const sign = Q2[3] < 0 ? -1 : 1;
  const rate = Math.abs(2 * Math.atan2(sign * Q2[1], sign * Q2[3])) / TICK;
  const k = FLARE_RESPONSE;
  state.spinSpeed += (k * k * (rate - state.spinRate) - 2 * k * state.spinSpeed) * TICK;
  state.spinRate = Math.max(0, state.spinRate + state.spinSpeed * TICK);
  state.spin = Math.min(1.3, (state.spinRate / FLARE_RATE) ** 2);
  state.closing = state.spinSpeed < -0.5 ? 1 : Math.max(0, state.closing - TICK / CLOSING_TIME);
}

export function formedRest(state, frame, i, out) {
  const { model } = state;
  const c = model.chain[i];
  const a = model.home[i];
  const k = i * 3;
  out[0] = model.rest[k] - model.anchorRest[a * 3];
  out[1] = model.rest[k + 1] - model.anchorRest[a * 3 + 1];
  out[2] = model.rest[k + 2] - model.anchorRest[a * 3 + 2];
  if (state.spin > 1e-3 && state.flare[i]) {
    const angle = state.flare[i] * state.spin;
    const arc = model.rootArc[i];
    out[0] += model.outward[i * 2] * arc * Math.sin(angle);
    out[1] += arc * (1 - Math.cos(angle));
    out[2] += model.outward[i * 2 + 1] * arc * Math.sin(angle);
  }
  const raise = state.raise[c];
  if (raise) {
    const arm = model.raise[c];
    rotate(W, 0, frame.quat, arm.anchor * 4, arm.side, 0, 0);
    quatDivide(Q, 0, frame.quat, a * 4, UNIT, 0);
    rotate(W, 0, Q, 0, W[0], W[1], W[2]);
    const { angle, from, to } = raise;
    const turn = arm.side * angle * smooth((Math.asin(Math.max(-1, Math.min(1, W[1]))) - from) / (to - from));
    const root = model.chainStart[c] * 3;
    const x = model.rest[k] - model.rest[root], y = model.rest[k + 1] - model.rest[root + 1];
    out[0] += x * (Math.cos(turn) - 1) - y * Math.sin(turn);
    out[1] += x * Math.sin(turn) + y * (Math.cos(turn) - 1);
  }
}

export function reel(state, k, tx, ty, tz) {
  const { x, xp } = state;
  const dx = tx - x[k], dy = ty - x[k + 1], dz = tz - x[k + 2];
  const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (far > SNAP) {
    const s = MAX_REEL / far;
    xp[k] = x[k] += dx * s;
    xp[k + 1] = x[k + 1] += dy * s;
    xp[k + 2] = x[k + 2] += dz * s;
  } else if (far > 0) {
    const nx = dx / far, ny = dy / far, nz = dz / far;
    const vx = x[k] - xp[k], vy = x[k + 1] - xp[k + 1], vz = x[k + 2] - xp[k + 2];
    const along = vx * nx + vy * ny + vz * nz;
    x[k] = tx;
    x[k + 1] = ty;
    x[k + 2] = tz;
    xp[k] = tx - (vx - nx * along);
    xp[k + 1] = ty - (vy - ny * along);
    xp[k + 2] = tz - (vz - nz * along);
  }
}

export function holdPose(state, frame, i) {
  const { model, x, goal } = state;
  const a = model.home[i];
  const k = i * 3;
  const q = k - 3;
  const cos = state.coneCos[i];
  if (cos > -1) {
    rotate(V, 0, frame.quat, a * 4, model.rest[k] - model.rest[q], model.rest[k + 1] - model.rest[q + 1], model.rest[k + 2] - model.rest[q + 2]);
    const dx = x[k] - x[q], dy = x[k + 1] - x[q + 1], dz = x[k + 2] - x[q + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const r = Math.sqrt(V[0] * V[0] + V[1] * V[1] + V[2] * V[2]);
    const along = (dx * V[0] + dy * V[1] + dz * V[2]) / r;
    if (d > 1e-9 && along < cos * d) {
      const nx = V[0] / r, ny = V[1] / r, nz = V[2] / r;
      const px = dx - nx * along, py = dy - ny * along, pz = dz - nz * along;
      const p = Math.sqrt(px * px + py * py + pz * pz);
      if (p > 1e-9) {
        const sin = (Math.sqrt(1 - cos * cos) * d) / p;
        reel(state, k, x[q] + nx * cos * d + px * sin, x[q + 1] + ny * cos * d + py * sin, x[q + 2] + nz * cos * d + pz * sin);
      }
    }
  }
  const inward = state.inward[i], back = state.back[i], front = state.front[i];
  if (inward === Infinity && back === Infinity && front === Infinity) return;
  quatDivide(Q, 0, frame.quat, a * 4, UNIT, 0);
  rotate(V, 0, Q, 0, x[k] - goal[k], x[k + 1] - goal[k + 1], x[k + 2] - goal[k + 2]);
  const side = Math.sign(model.rest[k] - model.anchorRest[a * 3]);
  let moved = false;
  if (V[0] * side < -inward) {
    V[0] = -inward * side;
    moved = true;
  }
  if (V[2] < -back) {
    V[2] = -back;
    moved = true;
  }
  if (V[2] > front) {
    V[2] = front;
    moved = true;
  }
  if (!moved) return;
  rotate(W, 0, frame.quat, a * 4, V[0], V[1], V[2]);
  reel(state, k, goal[k] + W[0], goal[k + 1] + W[1], goal[k + 2] + W[2]);
}
