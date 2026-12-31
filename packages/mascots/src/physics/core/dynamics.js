import { across, roll } from './bone-rotations.js';
import { CLOSING_DRAG, GRAVITY_REST, H, MAX_SPEED, SHEET, SNAP } from './constants.js';
import { quatBetween, quatDivide, quatLerp, quatMultiply, rotate } from './math.js';
import { holdPose, reel, formedRest } from './shaping.js';

const V = new Float64Array(3);
const W = new Float64Array(3);
const Q = new Float64Array(4);
const R = new Float64Array(3);
const UNIT = new Float64Array([0, 0, 0, 1]);
const KEEP = 0.9;
const ABREAST = 0.8;

export function updateVirtualAnchors(state, frame) {
  const { model, x } = state;
  const first = model.anchorNames.length;
  const r = model.rest;
  for (let v = 0; v < model.virtual.length; v++) {
    const { particle, base, root, sheet, column } = model.virtual[v];
    const a = (first + v) * 4;
    for (let d = 0; d < 4; d++) frame.quat[a + d] = frame.quat[base * 4 + d];
    for (let p = root; p <= particle; p++) {
      const i = p * 3;
      quatDivide(Q, 0, frame.quat, a, UNIT, 0);
      rotate(V, 0, Q, 0, x[i + 3] - x[i], x[i + 4] - x[i + 1], x[i + 5] - x[i + 2]);
      if (sheet) {
        across(sheet, x, column, p - root, W);
        rotate(R, 0, Q, 0, W[0], W[1], W[2]);
        across(sheet, r, column, p - root, W);
      }
      quatBetween(Q, 0, r[i + 3] - r[i], r[i + 4] - r[i + 1], r[i + 5] - r[i + 2], V[0], V[1], V[2]);
      if (sheet) roll(Q, 0, V[0], V[1], V[2], W[0], W[1], W[2], R[0], R[1], R[2]);
      quatMultiply(frame.quat, a, frame.quat, a, Q, 0);
    }
    for (let d = 0; d < 3; d++) frame.pos[(first + v) * 3 + d] = x[particle * 3 + d];
  }
  for (let n = 0; n < model.carried.length; n++) {
    const { base, carry, weight, offset } = model.carried[n];
    const a = first + model.virtual.length + n;
    rotate(V, 0, frame.quat, base * 4, offset[0], offset[1], offset[2]);
    for (let d = 0; d < 3; d++) {
      const by = frame.pos[base * 3 + d] + V[d];
      frame.pos[a * 3 + d] = by + (frame.pos[carry * 3 + d] - by) * weight;
    }
    quatLerp(frame.quat, a * 4, frame.quat, base * 4, frame.quat, carry * 4, weight);
  }
}

export function hang(state, frame) {
  const { model, x } = state;
  if (!model.virtual.length) return;
  updateVirtualAnchors(state, frame);
  for (let c = 0; c < model.chains.length; c++) {
    if (model.chainParentChain[c] < 0) continue;
    const a = model.goalAnchor[c];
    const start = model.chainStart[c];
    const root = start * 3;
    rotate(
      V, 0, frame.quat, a * 4,
      model.rest[root] - model.anchorRest[a * 3],
      model.rest[root + 1] - model.anchorRest[a * 3 + 1],
      model.rest[root + 2] - model.anchorRest[a * 3 + 2],
    );
    for (let d = 0; d < 3; d++) x[root + d] = frame.pos[a * 3 + d] + V[d];
    for (let i = start + 1; i < start + model.chainCount[c]; i++) keepLength(state, i, KEEP);
  }
}

export function updateGoals(state, frame) {
  const { model, goal } = state;
  for (let i = 0; i < model.count; i++) {
    const a = model.home[i];
    const k = i * 3;
    formedRest(state, frame, i, W);
    rotate(V, 0, frame.quat, a * 4, W[0], W[1], W[2]);
    goal[k] = frame.pos[a * 3] + V[0];
    goal[k + 1] = frame.pos[a * 3 + 1] + V[1];
    goal[k + 2] = frame.pos[a * 3 + 2] + V[2];
  }
}

export function updateDeltas(state) {
  const { sub, subPrev, delta, model } = state;
  for (let a = 0; a < model.anchorCount; a++) {
    quatDivide(Q, 0, subPrev.quat, a * 4, UNIT, 0);
    quatMultiply(delta.quat, a * 4, sub.quat, a * 4, Q, 0);
    rotate(V, 0, delta.quat, a * 4, subPrev.pos[a * 3], subPrev.pos[a * 3 + 1], subPrev.pos[a * 3 + 2]);
    delta.pos[a * 3] = sub.pos[a * 3] - V[0];
    delta.pos[a * 3 + 1] = sub.pos[a * 3 + 1] - V[1];
    delta.pos[a * 3 + 2] = sub.pos[a * 3 + 2] - V[2];
  }
}

export function integrate(state, time) {
  const { model, x, xp, sub, delta, wind, gravity } = state;
  const windy = wind[0] !== 0 || wind[1] !== 0 || wind[2] !== 0;
  const max = MAX_SPEED * H;
  const closing = (1 - CLOSING_DRAG * state.closing) ** (H * 60);
  for (let i = 0; i < model.count; i++) {
    if (model.pinned[i]) continue;
    const a = model.home[i];
    const k = i * 3;
    const px = x[k], py = x[k + 1], pz = x[k + 2];
    rotate(V, 0, delta.quat, a * 4, px, py, pz);
    const fx = V[0] + delta.pos[a * 3] - px;
    const fy = V[1] + delta.pos[a * 3 + 1] - py;
    const fz = V[2] + delta.pos[a * 3 + 2] - pz;
    const follow = state.follow[i];
    const cx = fx * follow, cy = fy * follow, cz = fz * follow;
    const bx = fx - cx, by = fy - cy, bz = fz - cz;
    const keep = (1 - state.damp[i]) * (state.flare[i] ? closing : 1);
    let vx = bx + (px - xp[k] - bx) * keep;
    let vy = by + (py - xp[k + 1] - by) * keep;
    let vz = bz + (pz - xp[k + 2] - bz) * keep;

    let wx = 0, wy = 0, wz = 0;
    if (windy) {
      const phase = model.rest[k] * 9 + model.rest[k + 1] * 5 + model.rest[k + 2] * 7;
      const gust = 1 + 0.3 * Math.sin(time * 1.9 + phase) + 0.2 * Math.sin(time * 5.2 + phase * 2);
      wx = wind[0] * gust * H;
      wy = wind[1] * gust * H;
      wz = wind[2] * gust * H;
    }
    const air = state.air[i];
    vx -= air * (vx + cx - wx);
    vy -= air * (vy + cy - wy);
    vz -= air * (vz + cz - wz);

    rotate(W, 0, sub.quat, a * 4, 0, GRAVITY_REST, 0);
    const g = state.gravityScale[i] * H * H;
    vx += (gravity[0] - W[0]) * g;
    vy += (gravity[1] - W[1]) * g;
    vz += (gravity[2] - W[2]) * g;

    const rx = vx - bx, ry = vy - by, rz = vz - bz;
    const speed = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (speed > max) {
      const s = max / speed;
      vx = bx + rx * s;
      vy = by + ry * s;
      vz = bz + rz * s;
    }
    xp[k] = px + cx;
    xp[k + 1] = py + cy;
    xp[k + 2] = pz + cz;
    x[k] = px + cx + vx;
    x[k + 1] = py + cy + vy;
    x[k + 2] = pz + cz + vz;
  }
}

function stopAt(state, k, dx, dy, dz, far, limit) {
  const { x, xp, goal } = state;
  const nx = dx / far, ny = dy / far, nz = dz / far;
  const vx = x[k] - xp[k], vy = x[k + 1] - xp[k + 1], vz = x[k + 2] - xp[k + 2];
  const out = Math.max(0, vx * nx + vy * ny + vz * nz);
  reel(state, k, goal[k] + nx * limit, goal[k + 1] + ny * limit, goal[k + 2] + nz * limit);
  if (far - limit > SNAP) return;
  xp[k] = x[k] - (vx - nx * out);
  xp[k + 1] = x[k + 1] - (vy - ny * out);
  xp[k + 2] = x[k + 2] - (vz - nz * out);
}

export function holdForm(state) {
  const { model, x, xp, goal, sub } = state;
  for (let c = 0; c < model.chains.length; c++) {
    const start = model.chainStart[c];
    const root = start * 3;
    for (let d = 0; d < 3; d++) {
      xp[root + d] = x[root + d];
      x[root + d] = goal[root + d];
    }
    for (let i = start + 1; i < start + model.chainCount[c]; i++) {
      const a = model.home[i];
      const k = i * 3;
      const q = k - 3;
      const stiff = state.stiff[i];
      const mix = state.localMix[i];
      let tx = goal[k], ty = goal[k + 1], tz = goal[k + 2];
      if (mix > 0) {
        rotate(V, 0, sub.quat, a * 4, model.rest[k] - model.rest[q], model.rest[k + 1] - model.rest[q + 1], model.rest[k + 2] - model.rest[q + 2]);
        tx += (x[q] + V[0] - tx) * mix;
        ty += (x[q + 1] + V[1] - ty) * mix;
        tz += (x[q + 2] + V[2] - tz) * mix;
      }
      x[k] += (tx - x[k]) * stiff;
      x[k + 1] += (ty - x[k + 1]) * stiff;
      x[k + 2] += (tz - x[k + 2]) * stiff;

      const dx = x[k] - goal[k], dy = x[k + 1] - goal[k + 1], dz = x[k + 2] - goal[k + 2];
      const far = dx * dx + dy * dy + dz * dz;
      const limit = state.maxDist[i];
      if (far > limit * limit) {
        stopAt(state, k, dx, dy, dz, Math.sqrt(far), limit);
      }
      holdPose(state, sub, i);
    }
  }
}

function pull(state, i, j, want, share) {
  const { x, invMass } = state;
  const wi = invMass[i], wj = invMass[j];
  const w = wi + wj;
  if (w === 0) return;
  const a = i * 3, b = j * 3;
  const dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1e-9) return;
  const s = ((d - want) / (d * w)) * share;
  x[a] += dx * s * wi;
  x[a + 1] += dy * s * wi;
  x[a + 2] += dz * s * wi;
  x[b] -= dx * s * wj;
  x[b + 1] -= dy * s * wj;
  x[b + 2] -= dz * s * wj;
}

export function weave(state, limitsOnly = false) {
  const { model, x } = state;
  for (let s = 0; s < model.sheets.length; s++) {
    const sheet = model.sheets[s];
    const tune = state.settings[sheet.group].weave ?? SHEET[sheet.group] ?? SHEET.apron;
    const open = Math.min(1, state.spin);
    const give = 1 - 0.85 * open;
    const max = tune.max + tune.open * open;
    const { edgeI, edgeJ, edgeRest, edgeKind } = sheet;
    for (let e = 0; e < edgeI.length; e++) {
      const i = edgeI[e], j = edgeJ[e];
      let want = edgeRest[e];
      const kind = edgeKind[e];
      let share = (kind === 1 ? tune.shear : tune.bend) * give;
      if (limitsOnly && kind !== 0) continue;
      if (kind === 0) {
        const a = i * 3, b = j * 3;
        const d = Math.hypot(x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]);
        const ratio = d / want;
        const soft = ratio > 1 ? tune.stretch * give : tune.squash;
        const bound = ratio > 1 ? max : tune.min;
        const past = ratio > 1 ? ratio > bound : ratio < bound;
        if (limitsOnly) {
          if (!past) continue;
          want *= bound;
          share = 1;
        } else {
          let goal = d + (want - d) * soft;
          if (ratio > 1) goal = Math.min(goal, want * bound);
          else goal = Math.max(goal, want * bound);
          want = goal;
          share = 1;
        }
      }
      pull(state, i, j, want, share);
    }
  }
}

export function keepAbreast(state) {
  const { model, x, xp, sub, invMass } = state;
  for (const { i, j, anchor, ahead, most } of model.abreast) {
    const p = i * 3, q = j * 3;
    const total = invMass[i] + invMass[j];
    if (!total) continue;
    rotate(V, 0, sub.quat, anchor * 4, 0, 0, 1);
    const off = (x[q] - x[p]) * V[0] + (x[q + 1] - x[p + 1]) * V[1] + (x[q + 2] - x[p + 2]) * V[2] - ahead;
    const past = Math.abs(off) - most;
    if (past <= 0) continue;
    const s = (Math.sign(off) * ABREAST * past) / total;
    for (let d = 0; d < 3; d++) {
      x[p + d] += V[d] * s * invMass[i];
      xp[p + d] += V[d] * s * invMass[i];
      x[q + d] -= V[d] * s * invMass[j];
      xp[q + d] -= V[d] * s * invMass[j];
    }
  }
}

export function keepLengths(state, exact) {
  const { model } = state;
  for (let c = 0; c < model.chains.length; c++) {
    const start = model.chainStart[c];
    const end = start + model.chainCount[c];
    for (let i = start + 1; i < end; i++) {
      if (exact) keepLength(state, i, KEEP);
      else pull(state, i - 1, i, model.length[i], 1);
    }
  }
}

export function keepLength(state, i, keep) {
  const { model, x } = state;
  const k = i * 3;
  const q = k - 3;
  const dx = x[k] - x[q], dy = x[k + 1] - x[q + 1], dz = x[k + 2] - x[q + 2];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1e-9) return;
  const s = model.length[i] / d;
  const xp = state.xp;
  const mx = x[q] + dx * s - x[k], my = x[q + 1] + dy * s - x[k + 1], mz = x[q + 2] + dz * s - x[k + 2];
  x[k] += mx;
  x[k + 1] += my;
  x[k + 2] += mz;
  if (keep) {
    xp[k] += mx * keep;
    xp[k + 1] += my * keep;
    xp[k + 2] += mz * keep;
  }
}
