import { PAIR, PROJECTION, projectTriangle, segmentSegment } from './closest.js';
import { CROSS_DEPTH, MAX_CONTACT } from './constants.js';

const BEST = new Float64Array(3);
export const NEAR = 4;
const MARGIN = 0.13;
const CLOSE = 0.045;
const DISTANCE = new Float64Array(NEAR);

function nudge(state, i, dx, dy, dz) {
  const { x, xp } = state;
  const k = i * 3;
  x[k] += dx;
  x[k + 1] += dy;
  x[k + 2] += dz;
  xp[k] += dx;
  xp[k + 1] += dy;
  xp[k + 2] += dz;
}

function brake(state, i, vx, vy, vz, share) {
  const { xp } = state;
  const k = i * 3;
  xp[k] += vx * share;
  xp[k + 1] += vy * share;
  xp[k + 2] += vz * share;
}

export function findNearTriangles(state) {
  const { model, x, near, nearCount, boxes, ticks } = state;
  for (let s = 0; s < model.sheets.length; s++) {
    const { tris } = model.sheets[s];
    const box = boxes[s];
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
      for (let d = 0; d < 3; d++) {
        box[t * 2 + d] = Math.min(x[a + d], x[b + d], x[c + d]) - MARGIN;
        box[t * 2 + 3 + d] = Math.max(x[a + d], x[b + d], x[c + d]) + MARGIN;
      }
    }
  }
  const samples = model.samples;
  for (let n = 0; n < samples.length; n++) {
    const { indices, weights, side, candidates, sheet: sheetId, around } = samples[n];
    if (around && ticks > 0 && (n + ticks) & 1) continue;
    const sheet = model.sheets[sheetId];
    let px = 0, py = 0, pz = 0;
    for (let j = 0; j < indices.length; j++) {
      const k = indices[j] * 3;
      px += x[k] * weights[j];
      py += x[k + 1] * weights[j];
      pz += x[k + 2] * weights[j];
    }
    const face = sheet.sign * side;
    const box = boxes[sheetId];
    let count = 0;
    let nearest = Infinity;
    for (let c = 0; c < candidates.length; c++) {
      const t = candidates[c] * 3;
      const o = t * 2;
      if (px < box[o] || py < box[o + 1] || pz < box[o + 2] || px > box[o + 3] || py > box[o + 4] || pz > box[o + 5]) continue;
      const a = sheet.tris[t] * 3, b = sheet.tris[t + 1] * 3, d = sheet.tris[t + 2] * 3;
      if (!projectTriangle(x, a, b, d, px, py, pz, face, 0.3)) continue;
      const distance = Math.abs(PROJECTION[0]);
      if (distance > CROSS_DEPTH * 1.7) continue;
      let slot = count;
      if (count === NEAR) {
        slot = 0;
        for (let s = 1; s < NEAR; s++) if (DISTANCE[s] > DISTANCE[slot]) slot = s;
        if (distance >= DISTANCE[slot]) continue;
      } else count++;
      near[n * NEAR + slot] = t;
      DISTANCE[slot] = distance;
      if (distance < nearest) nearest = distance;
    }
    nearCount[n] = nearest < CLOSE ? count : 0;
  }
}

function anyLost(lost, indices) {
  for (let j = 0; j < indices.length; j++) if (lost[indices[j]]) return true;
  return false;
}

export function collideSheetLayers(state) {
  const { model, x, xp, invMass, radius, near, nearCount, lost } = state;
  const samples = model.samples;
  for (let n = 0; n < samples.length; n++) {
    const sample = samples[n];
    const sheet = model.sheets[sample.sheet];
    const { indices, weights, side } = sample;
    const nearby = nearCount[n];
    if (nearby === 0 || anyLost(lost, indices)) continue;
    let px = 0, py = 0, pz = 0;
    for (let j = 0; j < indices.length; j++) {
      const k = indices[j] * 3;
      px += x[k] * weights[j];
      py += x[k + 1] * weights[j];
      pz += x[k + 2] * weights[j];
    }
    const thick = Math.min(side > 0 ? radius[indices[0]] : state.sheetRadius[sample.sheet], sample.allowed);
    const depth = model.chains[model.chain[indices[0]]].sheet ? CROSS_DEPTH * 1.7 : CROSS_DEPTH;

    let found = -1;
    let height = Infinity;
    let nx = 0, ny = 0, nz = 0;
    const face = sheet.sign * side;
    for (let c = 0; c < nearby; c++) {
      const t = near[n * NEAR + c];
      const a = sheet.tris[t] * 3, b = sheet.tris[t + 1] * 3, d = sheet.tris[t + 2] * 3;
      if (lost[a / 3] || lost[b / 3] || lost[d / 3]) continue;
      if (!projectTriangle(x, a, b, d, px, py, pz, face)) continue;
      const h = PROJECTION[0];
      if (Math.abs(h) >= Math.abs(height) || h < -depth) continue;
      found = t;
      height = h;
      nx = PROJECTION[4];
      ny = PROJECTION[5];
      nz = PROJECTION[6];
      BEST[0] = PROJECTION[1];
      BEST[1] = PROJECTION[2];
      BEST[2] = PROJECTION[3];
    }
    if (found < 0 || height >= thick) continue;

    const { point, tri } = sample;
    let denom = 0;
    let heaviest = 0;
    for (let j = 0; j < indices.length; j++) {
      const w = invMass[indices[j]] * point;
      denom += w * weights[j] * weights[j];
      heaviest = Math.max(heaviest, w);
    }
    for (let j = 0; j < 3; j++) {
      const w = invMass[sheet.tris[found + j]] * tri;
      denom += w * BEST[j] * BEST[j];
    }
    denom = Math.max(denom, 0.3 * heaviest);
    if (denom <= 0) continue;
    const lambda = Math.min(MAX_CONTACT, thick - height) / denom;

    let sx = 0, sy = 0, sz = 0;
    for (let j = 0; j < indices.length; j++) {
      const k = indices[j] * 3;
      sx += (x[k] - xp[k]) * weights[j];
      sy += (x[k + 1] - xp[k + 1]) * weights[j];
      sz += (x[k + 2] - xp[k + 2]) * weights[j];
    }
    for (let j = 0; j < 3; j++) {
      const k = sheet.tris[found + j] * 3;
      sx -= (x[k] - xp[k]) * BEST[j];
      sy -= (x[k + 1] - xp[k + 1]) * BEST[j];
      sz -= (x[k + 2] - xp[k + 2]) * BEST[j];
    }
    const sn = sx * nx + sy * ny + sz * nz;
    const grip = state.friction[indices[0]];
    const closing = Math.min(0, sn) - sn * grip;
    sx = (sx - nx * sn) * grip + nx * (closing + sn * grip);
    sy = (sy - ny * sn) * grip + ny * (closing + sn * grip);
    sz = (sz - nz * sn) * grip + nz * (closing + sn * grip);

    for (let j = 0; j < indices.length; j++) {
      const i = indices[j];
      const move = invMass[i] * point * weights[j] * lambda;
      if (move <= 0) continue;
      nudge(state, i, nx * move, ny * move, nz * move);
      brake(state, i, sx, sy, sz, (invMass[i] * weights[j]) / denom);
    }
    for (let j = 0; j < 3; j++) {
      const i = sheet.tris[found + j];
      const move = -invMass[i] * tri * BEST[j] * lambda;
      if (move >= 0) continue;
      nudge(state, i, nx * move, ny * move, nz * move);
      brake(state, i, sx, sy, sz, (-invMass[i] * BEST[j]) / denom);
    }
  }
}

export function gatherStrandPairs(state, spare) {
  const { model, x, radius, search } = state;
  const { strandPairs, strandRest, segA, segB } = model;
  let found = 0;
  for (let n = 0; n < strandRest.length; n++) {
    const s = strandPairs[n * 2], u = strandPairs[n * 2 + 1];
    const reach = Math.min(radius[segB[s]] + radius[segB[u]], strandRest[n]) + spare;
    let apart = false;
    for (let d = 0; d < 3 && !apart; d++) {
      const p = x[segA[s] * 3 + d], q = x[segB[s] * 3 + d], r = x[segA[u] * 3 + d], t = x[segB[u] * 3 + d];
      apart = Math.min(p, q) > Math.max(r, t) + reach || Math.max(p, q) < Math.min(r, t) - reach;
    }
    if (!apart) search.strandPairs[found++] = n;
  }
  search.strandPairCount = found;
}

export function collideStrandPairs(state) {
  const { model, x, invMass, radius, search } = state;
  const { strandPairs, strandRest, segA, segB } = model;
  for (let e = 0; e < search.strandPairCount; e++) {
    const n = search.strandPairs[e];
    const s = strandPairs[n * 2], u = strandPairs[n * 2 + 1];
    const a = segA[s], b = segB[s], c = segA[u], d = segB[u];
    const reach = Math.min(radius[b] + radius[d], strandRest[n]);
    const p = a * 3, q = b * 3, r = c * 3, t = d * 3;
    if (Math.min(x[p], x[q]) > Math.max(x[r], x[t]) + reach) continue;
    if (Math.max(x[p], x[q]) < Math.min(x[r], x[t]) - reach) continue;
    if (Math.min(x[p + 1], x[q + 1]) > Math.max(x[r + 1], x[t + 1]) + reach) continue;
    if (Math.max(x[p + 1], x[q + 1]) < Math.min(x[r + 1], x[t + 1]) - reach) continue;
    if (Math.min(x[p + 2], x[q + 2]) > Math.max(x[r + 2], x[t + 2]) + reach) continue;
    if (Math.max(x[p + 2], x[q + 2]) < Math.min(x[r + 2], x[t + 2]) - reach) continue;
    const d2 = segmentSegment(x[p], x[p + 1], x[p + 2], x[q], x[q + 1], x[q + 2], x[r], x[r + 1], x[r + 2], x[t], x[t + 1], x[t + 2]);
    if (d2 >= reach * reach || d2 < 1e-12) continue;
    const i = PAIR[0], j = PAIR[1];
    const dist = Math.sqrt(d2);
    const nx = (x[p] + (x[q] - x[p]) * i - x[r] - (x[t] - x[r]) * j) / dist;
    const ny = (x[p + 1] + (x[q + 1] - x[p + 1]) * i - x[r + 1] - (x[t + 1] - x[r + 1]) * j) / dist;
    const nz = (x[p + 2] + (x[q + 2] - x[p + 2]) * i - x[r + 2] - (x[t + 2] - x[r + 2]) * j) / dist;
    const wa = invMass[a], wb = invMass[b], wc = invMass[c], wd = invMass[d];
    let denom = wa * (1 - i) * (1 - i) + wb * i * i + wc * (1 - j) * (1 - j) + wd * j * j;
    denom = Math.max(denom, 0.3 * Math.max(wa, wb, wc, wd));
    if (denom <= 0) continue;
    const lambda = (0.15 * (reach - dist)) / denom;
    const ma = wa * (1 - i) * lambda, mb = wb * i * lambda, mc = -wc * (1 - j) * lambda, md = -wd * j * lambda;
    nudge(state, a, nx * ma, ny * ma, nz * ma);
    nudge(state, b, nx * mb, ny * mb, nz * mb);
    nudge(state, c, nx * mc, ny * mc, nz * mc);
    nudge(state, d, nx * md, ny * md, nz * md);
  }
}
