import { GUARD } from './constants.js';
import { quatDivide, rotate } from './math.js';

const V = new Float64Array(3);
const Q = new Float64Array(4);
const UNIT = new Float64Array([0, 0, 0, 1]);
const TURN = Math.PI * 2;
const wrap = (a) => a - TURN * Math.round(a / TURN);

function toRestSpace(state, sheet, out) {
  const { model, x, sub } = state;
  const a = sheet.anchor;
  quatDivide(Q, 0, sub.quat, a * 4, UNIT, 0);
  for (let n = 0; n < sheet.grid.length; n++) {
    const k = sheet.grid[n] * 3;
    rotate(V, 0, Q, 0, x[k] - sub.pos[a * 3], x[k + 1] - sub.pos[a * 3 + 1], x[k + 2] - sub.pos[a * 3 + 2]);
    out[k] = V[0] + model.anchorRest[a * 3];
    out[k + 1] = V[1] + model.anchorRest[a * 3 + 1];
    out[k + 2] = V[2] + model.anchorRest[a * 3 + 2];
  }
}

function limitRise(model, t, i, q) {
  const k = i * 3, p = q * 3;
  const length = model.length[i];
  const rise = GUARD.rise * length;
  if (t[k + 1] - t[p + 1] <= rise) return;
  let dx = t[k] - t[p], dz = t[k + 2] - t[p + 2];
  let flat = Math.hypot(dx, dz);
  if (flat < 0.3 * length) {
    dx = model.rest[k] - model.rest[p];
    dz = model.rest[k + 2] - model.rest[p + 2];
    flat = Math.hypot(dx, dz) || 1;
  }
  const s = Math.sqrt(length * length - rise * rise) / flat;
  t[k] = t[p] + dx * s;
  t[k + 1] = t[p + 1] + rise;
  t[k + 2] = t[p + 2] + dz * s;
}

function limitRing(model, sheet, t, r, centres, { angle, radius, moved }) {
  const { cols, rows, grid, ring } = sheet;
  const info = ring[r];
  let cx = 0, cz = 0;
  for (let c = 0; c < cols; c++) {
    const i = grid[c * rows + r];
    limitRise(model, t, i, grid[c * rows + r - 1]);
    cx += t[i * 3] / cols;
    cz += t[i * 3 + 2] / cols;
  }
  const off = Math.hypot(cx - info.x, cz - info.z);
  const reach = GUARD.centre * info.radius;
  if (off > reach) {
    const sx = (cx - info.x) * (1 - reach / off), sz = (cz - info.z) * (1 - reach / off);
    for (let c = 0; c < cols; c++) {
      const k = grid[c * rows + r] * 3;
      t[k] -= sx;
      t[k + 2] -= sz;
    }
    cx -= sx;
    cz -= sz;
  }
  centres[r * 2] = cx;
  centres[r * 2 + 1] = cz;

  let changed = 0;
  for (let c = 0; c < cols; c++) {
    const k = grid[c * rows + r] * 3;
    const dx = t[k] - cx, dz = t[k + 2] - cz;
    const rho = Math.hypot(dx, dz);
    let twist = wrap(Math.atan2(dx, dz) - info.angle[c]);
    const near = GUARD.radius * info.rho[c];
    let bit = 0;
    if (Math.abs(twist) > GUARD.twist) {
      twist = Math.sign(twist) * GUARD.twist;
      bit = 1;
    }
    if (rho < near) bit = 1;
    angle[c] = twist;
    radius[c] = Math.max(rho, near);
    moved[c] = bit;
    changed |= bit;
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let c = 0; c < cols; c++) {
      const j = (c + 1) % cols;
      const step = info.step[c];
      const short = GUARD.gap * step - (step + angle[j] - angle[c]);
      if (short <= 0) continue;
      angle[c] -= short / 2;
      angle[j] += short / 2;
      moved[c] = moved[j] = 1;
      changed = 1;
    }
  }
  if (!changed) return;
  for (let c = 0; c < cols; c++) {
    if (!moved[c]) continue;
    const k = grid[c * rows + r] * 3;
    const a = info.angle[c] + angle[c];
    t[k] = cx + Math.sin(a) * radius[c];
    t[k + 2] = cz + Math.cos(a) * radius[c];
  }
}

function limitOver(model, sheet, t, centres, give) {
  const { over } = sheet;
  for (let n = 0; n < over.points.length; n++) {
    const i = over.points[n];
    const k = i * 3;
    limitRise(model, t, i, i - 1);
    let bx = 0, by = 0, bz = 0, cx = 0, cz = 0;
    for (let j = 0; j < 3; j++) {
      const p = over.indices[n * 3 + j] * 3;
      const w = over.weights[n * 3 + j];
      bx += t[p] * w;
      by += t[p + 1] * w;
      bz += t[p + 2] * w;
      const row = over.rings[n * 3 + j] * 2;
      cx += centres[over.base][row] * w;
      cz += centres[over.base][row + 1] * w;
    }
    let nx = bx - cx, nz = bz - cz;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l;
    nz /= l;
    let dx = t[k] - bx, dy = t[k + 1] - by, dz = t[k + 2] - bz;
    const height = dx * nx + dz * nz;
    const lift = over.height[n] - give - height;
    if (lift > 0) {
      dx += nx * lift;
      dz += nz * lift;
    }
    const far = Math.hypot(dx, dy, dz);
    const s = far > GUARD.slide ? GUARD.slide / far : 1;
    if (lift <= 0 && s === 1) continue;
    t[k] = bx + dx * s;
    t[k + 1] = by + dy * s;
    t[k + 2] = bz + dz * s;
  }
}

function bringHome(state, i) {
  const { x, xp, goal } = state;
  for (let k = i * 3; k < i * 3 + 3; k++) {
    const move = (goal[k] - x[k]) * GUARD.pull;
    x[k] += move;
    xp[k] += move;
  }
}

function correct(state, sheet, i, t) {
  const { model, sub } = state;
  const a = sheet.anchor;
  const k = i * 3;
  rotate(
    V, 0, sub.quat, a * 4,
    t[k] - model.anchorRest[a * 3],
    t[k + 1] - model.anchorRest[a * 3 + 1],
    t[k + 2] - model.anchorRest[a * 3 + 2],
  );
  return moveTo(state, a, i, V[0] + sub.pos[a * 3], V[1] + sub.pos[a * 3 + 1], V[2] + sub.pos[a * 3 + 2]);
}

function tether(state, i, leash) {
  const { x, goal, model } = state;
  const k = i * 3;
  const dx = x[k] - goal[k], dy = x[k + 1] - goal[k + 1], dz = x[k + 2] - goal[k + 2];
  const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (far <= leash) return 0;
  const s = leash / far;
  return moveTo(state, model.home[i], i, goal[k] + dx * s, goal[k + 1] + dy * s, goal[k + 2] + dz * s);
}

function moveTo(state, a, i, wx, wy, wz) {
  const { x, xp, delta } = state;
  const k = i * 3;
  let nx = wx - x[k], ny = wy - x[k + 1], nz = wz - x[k + 2];
  const far = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (far < 1e-7) return 0;
  nx /= far;
  ny /= far;
  nz /= far;
  const step = Math.min(far, GUARD.push);
  x[k] += nx * step;
  x[k + 1] += ny * step;
  x[k + 2] += nz * step;
  xp[k] += nx * step;
  xp[k + 1] += ny * step;
  xp[k + 2] += nz * step;
  rotate(V, 0, delta.quat, a * 4, x[k], x[k + 1], x[k + 2]);
  const against =
    (x[k] - xp[k] - (V[0] + delta.pos[a * 3] - x[k])) * nx +
    (x[k + 1] - xp[k + 1] - (V[1] + delta.pos[a * 3 + 1] - x[k + 1])) * ny +
    (x[k + 2] - xp[k + 2] - (V[2] + delta.pos[a * 3 + 2] - x[k + 2])) * nz;
  if (against < 0) {
    xp[k] += nx * against;
    xp[k + 1] += ny * against;
    xp[k + 2] += nz * against;
  }
  return far;
}

export function guardSheets(state) {
  const { model, guard: t } = state;
  let worst = 0;
  for (let s = 0; s < model.sheets.length; s++) {
    const sheet = model.sheets[s];
    const leash = sheet.ring || sheet.over ? 0 : state.settings[sheet.group].leash;
    if (!leash) toRestSpace(state, sheet, t);
    if (sheet.ring) for (let r = 1; r < sheet.rows; r++) limitRing(model, sheet, t, r, state.ringCentre[s], state.work);
    else if (sheet.over) limitOver(model, sheet, t, state.ringCentre, state.settings[sheet.group].give ?? GUARD.give);
    for (let c = 0; c < sheet.cols; c++) {
      for (let r = 1; r < sheet.rows; r++) {
        const i = sheet.grid[c * sheet.rows + r];
        const far = leash ? tether(state, i, leash) : correct(state, sheet, i, t);
        if (far > GUARD.adrift) state.lost[i] = GUARD.home;
        else if (far > GUARD.wake && !state.lost[i]) state.lost[i] = 1;
        else if (state.lost[i]) state.lost[i]--;
        if (state.lost[i] > 1) bringHome(state, i);
        if (far > worst) worst = far;
      }
    }
  }
  if (worst > GUARD.wreck) for (const sheet of model.sheets) for (const i of sheet.grid) state.lost[i] = GUARD.home;
  if (worst > state.tangled) state.tangled = worst;
}
