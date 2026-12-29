import { HIT, PAIR, segmentSegment, segmentTriangle } from './closest.js';
import { CLOTH_FLOOR, LAYER_GAP } from './constants.js';
import { rotate } from './math.js';

const V = new Float64Array(3);
const N = new Float64Array(3);
const B = new Float64Array(3);
const WRONG_SIDE = 0.07;
const MAX_PUSH = 0.015;

export function updateColliders(state) {
  const { model, sub, x, colA, colB, colAp, colBp } = state;
  colAp.set(colA);
  colBp.set(colB);
  for (let c = 0; c < model.colliders.length; c++) {
    const col = model.colliders[c];
    const k = c * 3;
    if (col.anchor < 0) {
      for (let d = 0; d < 3; d++) {
        colA[k + d] = x[col.p0 * 3 + d];
        colB[k + d] = x[col.p1 * 3 + d];
      }
      continue;
    }
    const a = col.anchor;
    rotate(V, 0, sub.quat, a * 4, col.localA[0], col.localA[1], col.localA[2]);
    for (let d = 0; d < 3; d++) colA[k + d] = sub.pos[a * 3 + d] + V[d];
    rotate(V, 0, sub.quat, a * 4, col.localB[0], col.localB[1], col.localB[2]);
    for (let d = 0; d < 3; d++) colB[k + d] = sub.pos[a * 3 + d] + V[d];
  }
}

function settle(state, i, nx, ny, nz, cx, cy, cz) {
  const { x, xp } = state;
  const k = i * 3;
  const vx = x[k] - xp[k] - cx, vy = x[k + 1] - xp[k + 1] - cy, vz = x[k + 2] - xp[k + 2] - cz;
  const vn = vx * nx + vy * ny + vz * nz;
  const keep = 1 - state.friction[i];
  xp[k] = x[k] - cx - (vx - nx * vn) * keep;
  xp[k + 1] = x[k + 1] - cy - (vy - ny * vn) * keep;
  xp[k + 2] = x[k + 2] - cz - (vz - nz * vn) * keep;
}

function yieldEnd(state, i, dx, dy, dz) {
  const { x, xp, model } = state;
  if (model.pinned[i]) return;
  const k = i * 3;
  x[k] += dx;
  x[k + 1] += dy;
  x[k + 2] += dz;
  xp[k] += dx * 0.7;
  xp[k + 1] += dy * 0.7;
  xp[k + 2] += dz * 0.7;
}

const sheetThickness = (state, sheet) => {
  let thickness = state.settings[sheet.group].radius;
  for (let n = 0; n < sheet.under.length; n++) thickness += state.settings[sheet.under[n]].radius + LAYER_GAP;
  return thickness;
};

export function gatherSheets(state, spare) {
  const { model, x, colA, colB, search } = state;
  for (let s = 0; s < model.sheets.length; s++) {
    const sheet = model.sheets[s];
    const { tris, first } = search.sheets[s];
    const count = sheet.tris.length / 3;
    const thickness = sheetThickness(state, sheet) + spare;
    let found = 0;
    for (let slot = 0; slot < sheet.colliders.length; slot++) {
      first[slot] = found;
      const c = sheet.colliders[slot];
      const reach = model.colliders[c].r + thickness;
      for (let t = 0; t < count; t++) {
        if (sheet.restDist[slot * count + t] < 0) continue;
        let apart = false;
        for (let d = 0; d < 3 && !apart; d++) {
          const p = x[sheet.tris[t * 3] * 3 + d], q = x[sheet.tris[t * 3 + 1] * 3 + d], r = x[sheet.tris[t * 3 + 2] * 3 + d];
          const a = colA[c * 3 + d], b = colB[c * 3 + d];
          apart = Math.max(p, q, r) < Math.min(a, b) - reach || Math.min(p, q, r) > Math.max(a, b) + reach;
        }
        if (!apart) tris[found++] = t;
      }
    }
    first[sheet.colliders.length] = found;
  }
}

export function collideSheets(state) {
  const { model, x, colA, colB, colAp, colBp, invMass, lost, search } = state;
  for (let s = 0; s < model.sheets.length; s++) {
    const sheet = model.sheets[s];
    const tris = sheet.tris;
    const count = tris.length / 3;
    const thickness = sheetThickness(state, sheet);
    const near = search.sheets[s];
    for (let slot = 0; slot < sheet.colliders.length; slot++) {
      const c = sheet.colliders[slot];
      const col = model.colliders[c];
      const full = col.r + thickness;
      const k = c * 3;
      const ax = colA[k], ay = colA[k + 1], az = colA[k + 2];
      const bx = colB[k], by = colB[k + 1], bz = colB[k + 2];
      const minX = Math.min(ax, bx) - full, maxX = Math.max(ax, bx) + full;
      const minY = Math.min(ay, by) - full, maxY = Math.max(ay, by) + full;
      const minZ = Math.min(az, bz) - full, maxZ = Math.max(az, bz) + full;
      for (let e = near.first[slot]; e < near.first[slot + 1]; e++) {
        const t = near.tris[e];
        const rest = sheet.restDist[slot * count + t];
        const i0 = tris[t * 3], i1 = tris[t * 3 + 1], i2 = tris[t * 3 + 2];
        if (lost[i0] || lost[i1] || lost[i2]) continue;
        const p = i0 * 3, q = i1 * 3, r = i2 * 3;
        if (x[p] < minX && x[q] < minX && x[r] < minX) continue;
        if (x[p] > maxX && x[q] > maxX && x[r] > maxX) continue;
        if (x[p + 1] < minY && x[q + 1] < minY && x[r + 1] < minY) continue;
        if (x[p + 1] > maxY && x[q + 1] > maxY && x[r + 1] > maxY) continue;
        if (x[p + 2] < minZ && x[q + 2] < minZ && x[r + 2] < minZ) continue;
        if (x[p + 2] > maxZ && x[q + 2] > maxZ && x[r + 2] > maxZ) continue;

        const reach = Math.min(full, rest);
        const e1x = x[q] - x[p], e1y = x[q + 1] - x[p + 1], e1z = x[q + 2] - x[p + 2];
        const e2x = x[r] - x[p], e2y = x[r + 1] - x[p + 1], e2z = x[r + 2] - x[p + 2];
        let mx = e1y * e2z - e1z * e2y;
        let my = e1z * e2x - e1x * e2z;
        let mz = e1x * e2y - e1y * e2x;
        const len = Math.sqrt(mx * mx + my * my + mz * mz);
        if (len < 1e-10) continue;
        const face = (sheet.sign * sheet.sides[slot]) / len;
        mx *= face;
        my *= face;
        mz *= face;
        const ha = (ax - x[p]) * mx + (ay - x[p + 1]) * my + (az - x[p + 2]) * mz;
        const hb = (bx - x[p]) * mx + (by - x[p + 1]) * my + (bz - x[p + 2]) * mz;
        if (ha < -reach && hb < -reach) continue;
        if (ha > full + WRONG_SIDE && hb > full + WRONG_SIDE) continue;

        segmentTriangle(ax, ay, az, bx, by, bz, x[p], x[p + 1], x[p + 2], x[q], x[q + 1], x[q + 2], x[r], x[r + 1], x[r + 2], ha, hb);
        const u = HIT[0], v = HIT[1], w = HIT[2], along = HIT[3];
        const dist = Math.sqrt(HIT[4]);
        const dx = x[p] * u + x[q] * v + x[r] * w - (ax + (bx - ax) * along);
        const dy = x[p + 1] * u + x[q + 1] * v + x[r + 1] * w - (ay + (by - ay) * along);
        const dz = x[p + 2] * u + x[q + 2] * v + x[r + 2] * w - (az + (bz - az) * along);
        const side = dx * mx + dy * my + dz * mz;
        let push;
        if ((u > 1e-6 && v > 1e-6 && w > 1e-6) || dist < 1e-6) {
          if (side >= reach || side < -(full + WRONG_SIDE)) continue;
          push = reach - side;
          N[0] = mx;
          N[1] = my;
          N[2] = mz;
        } else {
          if (dist >= reach) continue;
          push = reach - dist;
          const mirror = side < 0 ? (2 * side) / dist : 0;
          N[0] = dx / dist - mirror * mx;
          N[1] = dy / dist - mirror * my;
          N[2] = dz / dist - mirror * mz;
        }
        push = Math.min(push, MAX_PUSH);
        B[0] = u;
        B[1] = v;
        B[2] = w;
        const two = col.anchor < 0;
        if (two) {
          const heavy = invMass[col.p1];
          const share = heavy / (heavy + 1 / state.settings[sheet.group].mass);
          const give = -push * share;
          yieldEnd(state, col.p0, N[0] * give * (1 - along), N[1] * give * (1 - along), N[2] * give * (1 - along));
          yieldEnd(state, col.p1, N[0] * give * along, N[1] * give * along, N[2] * give * along);
          push *= 1 - share;
        }
        const w0 = invMass[i0], w1 = invMass[i1], w2 = invMass[i2];
        const denom = Math.max(w0 * u * u + w1 * v * v + w2 * w * w, 0.3 * Math.max(w0, w1, w2));
        if (denom <= 0) continue;
        const lambda = push / denom;
        const vx = (colA[k] - colAp[k]) * (1 - along) + (colB[k] - colBp[k]) * along;
        const vy = (colA[k + 1] - colAp[k + 1]) * (1 - along) + (colB[k + 1] - colBp[k + 1]) * along;
        const vz = (colA[k + 2] - colAp[k + 2]) * (1 - along) + (colB[k + 2] - colBp[k + 2]) * along;
        for (let j = 0; j < 3; j++) {
          const i = tris[t * 3 + j];
          const move = invMass[i] * B[j] * lambda;
          if (move <= 0) continue;
          x[i * 3] += N[0] * move;
          x[i * 3 + 1] += N[1] * move;
          x[i * 3 + 2] += N[2] * move;
          settle(state, i, N[0], N[1], N[2], vx, vy, vz);
        }
      }
    }
  }
}

export function gatherStrands(state, spare) {
  const { model, x, colA, colB, radius, search } = state;
  const { bodyPairs, bodyRest, segA, segB } = model;
  let found = 0;
  for (let n = 0; n < bodyRest.length; n++) {
    const p = segA[bodyPairs[n * 2]], q = segB[bodyPairs[n * 2]];
    const c = bodyPairs[n * 2 + 1];
    const reach = Math.min(model.colliders[c].r + radius[q] + state.pad[n], bodyRest[n]) + spare;
    let apart = false;
    for (let d = 0; d < 3 && !apart; d++) {
      const i = x[p * 3 + d], j = x[q * 3 + d], a = colA[c * 3 + d], b = colB[c * 3 + d];
      apart = Math.min(i, j) > Math.max(a, b) + reach || Math.max(i, j) < Math.min(a, b) - reach;
    }
    if (!apart) search.strands[found++] = n;
  }
  search.strandCount = found;
}

export function collideStrands(state) {
  const { model, x, goal, colA, colB, colAp, colBp, invMass, radius, search } = state;
  const { bodyPairs, bodyRest, segA, segB } = model;
  for (let e = 0; e < search.strandCount; e++) {
    const n = search.strands[e];
    const s = bodyPairs[n * 2];
    const c = bodyPairs[n * 2 + 1];
    const a = segA[s], b = segB[s];
    const col = model.colliders[c];
    const reach = Math.min(col.r + radius[b] + state.pad[n], bodyRest[n]);
    const k = c * 3, p = a * 3, q = b * 3;
    if (Math.min(x[p], x[q]) > Math.max(colA[k], colB[k]) + reach) continue;
    if (Math.max(x[p], x[q]) < Math.min(colA[k], colB[k]) - reach) continue;
    if (Math.min(x[p + 1], x[q + 1]) > Math.max(colA[k + 1], colB[k + 1]) + reach) continue;
    if (Math.max(x[p + 1], x[q + 1]) < Math.min(colA[k + 1], colB[k + 1]) - reach) continue;
    if (Math.min(x[p + 2], x[q + 2]) > Math.max(colA[k + 2], colB[k + 2]) + reach) continue;
    if (Math.max(x[p + 2], x[q + 2]) < Math.min(colA[k + 2], colB[k + 2]) - reach) continue;
    const d2 = segmentSegment(x[p], x[p + 1], x[p + 2], x[q], x[q + 1], x[q + 2], colA[k], colA[k + 1], colA[k + 2], colB[k], colB[k + 1], colB[k + 2]);
    if (d2 >= reach * reach) continue;
    const u = PAIR[0], t = PAIR[1];
    const cx = colA[k] + (colB[k] - colA[k]) * t;
    const cy = colA[k + 1] + (colB[k + 1] - colA[k + 1]) * t;
    const cz = colA[k + 2] + (colB[k + 2] - colA[k + 2]) * t;
    let dx = x[p] + (x[q] - x[p]) * u - cx;
    let dy = x[p + 1] + (x[q + 1] - x[p + 1]) * u - cy;
    let dz = x[p + 2] + (x[q + 2] - x[p + 2]) * u - cz;
    let dist = Math.sqrt(d2);
    let push = reach - dist;
    if (dist < reach * 0.6) {
      const gx = goal[p] + (goal[q] - goal[p]) * u - cx;
      const gy = goal[p + 1] + (goal[q + 1] - goal[p + 1]) * u - cy;
      const gz = goal[p + 2] + (goal[q + 2] - goal[p + 2]) * u - cz;
      const g = Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (g > 1e-6 && gx * dx + gy * dy + gz * dz <= 0) {
        dx = gx;
        dy = gy;
        dz = gz;
        dist = g;
      }
    }
    if (dist < 1e-9) continue;
    const nx = dx / dist, ny = dy / dist, nz = dz / dist;
    const w0 = invMass[a], w1 = invMass[b];
    const two = col.anchor < 0;
    const t0 = two ? invMass[col.p0] : 0;
    const t1 = two ? invMass[col.p1] : 0;
    let denom = w0 * (1 - u) * (1 - u) + w1 * u * u + t0 * (1 - t) * (1 - t) + t1 * t * t;
    denom = Math.max(denom, 0.3 * Math.max(w0, w1));
    if (denom <= 0) continue;
    push = Math.min(push, 0.05);
    const lambda = push / denom;
    const vx = (colA[k] - colAp[k]) * (1 - t) + (colB[k] - colBp[k]) * t;
    const vy = (colA[k + 1] - colAp[k + 1]) * (1 - t) + (colB[k + 1] - colBp[k + 1]) * t;
    const vz = (colA[k + 2] - colAp[k + 2]) * (1 - t) + (colB[k + 2] - colBp[k + 2]) * t;
    const m0 = w0 * (1 - u) * lambda;
    if (m0 > 0) {
      x[p] += nx * m0;
      x[p + 1] += ny * m0;
      x[p + 2] += nz * m0;
      settle(state, a, nx, ny, nz, vx, vy, vz);
    }
    const m1 = w1 * u * lambda;
    if (m1 > 0) {
      x[q] += nx * m1;
      x[q + 1] += ny * m1;
      x[q + 2] += nz * m1;
      settle(state, b, nx, ny, nz, vx, vy, vz);
    }
    if (two) {
      const n0 = -t0 * (1 - t) * lambda;
      const n1 = -t1 * t * lambda;
      yieldEnd(state, col.p0, nx * n0, ny * n0, nz * n0);
      yieldEnd(state, col.p1, nx * n1, ny * n1, nz * n1);
    }
  }
}

export function collideFloor(state) {
  const { model, x } = state;
  for (let i = 0; i < model.count; i++) {
    if (model.pinned[i] || !model.layers[model.group[i]].floor) continue;
    const sheet = model.chains[model.chain[i]].sheet;
    const floor = model.floorY + Math.min(sheet ? CLOTH_FLOOR : state.radius[i], model.floorRest[i]);
    if (x[i * 3 + 1] >= floor) continue;
    x[i * 3 + 1] = floor;
    settle(state, i, 0, 1, 0, 0, 0, 0);
  }
}
