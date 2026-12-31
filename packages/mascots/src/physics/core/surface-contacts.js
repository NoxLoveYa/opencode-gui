import { BAND, CELL, sample, SAMPLE } from '../collision/field.js';
import { PROJECTION, projectTriangle } from './closest.js';
import { quatBetween, quatMultiply, rotate } from './math.js';

const MARGIN = 0.0015;
const SHEET_HALF = 0.004;
const THICK = 0.75;
const SHEET_DEPTH = 0.05;
const SHRINK = 0.13 - SHEET_DEPTH;
const CLEAR = 0.02;
const MAX_PUSH = 0.003;
const NEAR_SHEETS = 3;
const HOOK = 0.35;
const NEAR_ENOUGH = 0.012;
const MAX_PAIRS = 6;

const UNDER = new Set(['torso', 'hips', 'legs']);
const HOOKS = new Set(['arms', 'hands', 'sleeves']);

const V = new Float64Array(3);
const W = new Float64Array(3);
const D = new Float64Array(4);

export function buildSurfaces(model, solids) {
  const { rest, chainStart, rig } = model;
  const apart = new Set((rig.apart ?? []).flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  const meets = (a, b) => a !== b && !apart.has(`${a}|${b}`);

  const segments = [];
  const segmentAt = new Map();
  const segment = (chain, index) => {
    const key = chain * 64 + index;
    let s = segmentAt.get(key);
    if (s === undefined) {
      const p0 = chainStart[chain] + index;
      segmentAt.set(key, (s = segments.push({ chain, p0, p1: p0 + 1, anchor: model.goalAnchor[chain] }) - 1));
    }
    return s;
  };
  const chainBone = new Map(rig.chains.flatMap((c, ci) => c.bones.map((b, i) => [rig.index[b], [ci, Math.min(i, c.points.length - 2)]])));

  const fields = [
    ...solids.bones.map((b) => ({ group: b.group, field: b.field, anchor: model.anchorNames.indexOf(b.bone), segment: -1, p0: -1, p1: -1, chain: -1, hooks: HOOKS.has(b.group) })),
    ...solids.segments.map((s) => {
      const n = segment(s.chain, s.segment);
      const { p0, p1, anchor } = segments[n];
      return { group: s.group, field: s.field, anchor, segment: n, p0, p1, chain: s.chain, hooks: HOOKS.has(s.group) };
    }),
  ];

  const ids = [], weights = [], offsets = [], points = [], swings = [], boneAnchor = [], boneWeight = [], boneLocal = [];
  const clusters = [];
  const skinned = (p, skin, own) => {
    const parts = new Map();
    const body = new Map();
    for (const [bone, w] of skin) {
      if (!(w > 0)) continue;
      const on = chainBone.get(bone);
      if (on) parts.set(segment(on[0], on[1]), (parts.get(segment(on[0], on[1])) ?? 0) + w);
      else {
        const name = solids.boneOf[bone];
        body.set(name, (body.get(name) ?? 0) + w);
      }
    }
    const two = [...parts].sort((a, b) => b[1] - a[1]).slice(0, 2);
    const [name, share] = [...body].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
    const anchor = name ? model.anchorNames.indexOf(name) : -1;
    const held = anchor >= 0 ? share : 0;
    const total = two.reduce((sum, [, w]) => sum + w, held);
    const particles = [own.p0, own.p1, own.p0, own.p1];
    const shares = [0, 0, 0, 0];
    const turned = [0, 0, 0, 0, 0, 0];
    const used = [-1, -1];
    two.forEach(([s, w], n) => {
      const { p0, p1 } = segments[s];
      const a = [rest[p0 * 3], rest[p0 * 3 + 1], rest[p0 * 3 + 2]];
      const ab = [0, 1, 2].map((d) => rest[p1 * 3 + d] - a[d]);
      const l = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
      const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l));
      const k = w / total;
      particles[n * 2] = p0;
      particles[n * 2 + 1] = p1;
      shares[n * 2] = k * (1 - t);
      shares[n * 2 + 1] = k * t;
      for (let d = 0; d < 3; d++) turned[n * 3 + d] = k * (p[d] - a[d] - ab[d] * t);
      used[n] = s;
    });
    ids.push(...particles);
    weights.push(...shares);
    offsets.push(...turned);
    swings.push(...used);
    boneAnchor.push(held ? anchor : -1);
    boneWeight.push(held / total);
    for (let d = 0; d < 3; d++) boneLocal.push(held ? (held / total) * (p[d] - model.anchorRest[anchor * 3 + d]) : 0);
    points.push(...p);
  };

  for (const s of solids.segments) {
    const p0 = chainStart[s.chain] + s.segment, p1 = p0 + 1;
    const from = points.length / 3;
    for (let i = 0; i < s.skin.length; i++) skinned([s.points[i * 3], s.points[i * 3 + 1], s.points[i * 3 + 2]], s.skin[i], { p0, p1 });
    if (points.length / 3 > from) clusters.push({ group: s.group, chain: s.chain, sheet: -1, from, to: points.length / 3 });
  }

  for (const patch of solids.sheets) {
    const sheetId = model.sheets.findIndex((s) => s.chainIds.includes(patch.chain));
    const sheet = model.sheets[sheetId];
    const column = sheet.chainIds.indexOf(patch.chain);
    const near = [];
    for (let t = 0; t < sheet.tris.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const i = sheet.tris[t + k];
        const c = sheet.chainIds.indexOf(model.chain[i]);
        const across = Math.abs(c - column);
        if (Math.min(across, sheet.closed ? sheet.cols - across : across) <= 1 && Math.abs(i - chainStart[model.chain[i]] - patch.segment - 0.5) <= 1.5) {
          near.push(t);
          break;
        }
      }
    }
    const from = points.length / 3;
    for (let i = 0; i < patch.points.length; i += 3) {
      const p = [patch.points[i], patch.points[i + 1], patch.points[i + 2]];
      let best = Infinity, found = null;
      for (const t of near) {
        const [a, b, c] = [sheet.tris[t] * 3, sheet.tris[t + 1] * 3, sheet.tris[t + 2] * 3];
        if (!projectTriangle(rest, a, b, c, p[0], p[1], p[2], sheet.sign, 1.5)) continue;
        const [h, u, v, w] = PROJECTION;
        const cu = Math.max(0, u), cv = Math.max(0, v), cw = Math.max(0, w), sum = cu + cv + cw;
        const q = [0, 1, 2].map((d) => (rest[a + d] * cu + rest[b + d] * cv + rest[c + d] * cw) / sum);
        const far = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
        if (far < best) {
          best = far;
          found = { t, shares: [cu / sum, cv / sum, cw / sum], h };
        }
      }
      if (!found) continue;
      const tri = [sheet.tris[found.t], sheet.tris[found.t + 1], sheet.tris[found.t + 2]];
      ids.push(...tri, tri[0]);
      weights.push(...found.shares, 0);
      offsets.push(found.h, 0, 0, 0, 0, 0);
      swings.push(-1, -1);
      boneAnchor.push(-1);
      boneWeight.push(0);
      boneLocal.push(0, 0, 0);
      points.push(...p);
    }
    if (points.length / 3 > from) clusters.push({ group: patch.group, chain: patch.chain, sheet: sheetId, from, to: points.length / 3 });
  }

  const finger = rig.spec.finger ?? 0;
  const probing = points.length / 3;
  for (const bone of solids.bones) {
    if (!bone.points) continue;
    const from = points.length / 3;
    for (let i = 0; i < bone.points.length; i += 3) {
      const anchor = model.anchorNames.indexOf(bone.on[i / 3]);
      ids.push(0, 0, 0, 0);
      weights.push(0, 0, 0, 0);
      offsets.push(0, 0, 0, 0, 0, 0);
      swings.push(-1, -1);
      boneAnchor.push(anchor);
      boneWeight.push(1);
      for (let d = 0; d < 3; d++) boneLocal.push(bone.points[i + d] - model.anchorRest[anchor * 3 + d]);
      points.push(bone.points[i], bone.points[i + 1], bone.points[i + 2]);
    }
    if (points.length / 3 > from) clusters.push({ group: bone.group, chain: -1, sheet: -1, from, to: points.length / 3, probes: true });
  }

  const count = points.length / 3;
  const rests = (cloth, group) => (rig.spec.layers[group]?.chains ?? []).includes(cloth);
  const onCloth = new Uint8Array(count);
  for (let n = 0; n < clusters.length; n++) {
    const c = clusters[n];
    if (c.sheet < 0) for (let i = c.from; i < c.to; i++) onCloth[i] = 1;
  }
  const partners = clusters.map((c) => (c.probes ? [] : fields).map((f, k) => (meets(c.group, f.group) && !(f.chain >= 0 ? f.chain === c.chain || (c.sheet >= 0 && rests(c.group, f.group)) : c.sheet >= 0 && UNDER.has(f.group)) ? k : -1)).filter((k) => k >= 0));
  const lies = (cloth, group) => rests(cloth, group) && !(rig.spec.layers[cloth]?.colliders ?? []).includes(group) && group !== 'tail' && rig.spec.layers[group].drawn !== false;
  const layered = clusters.map((c) => model.sheets.map((s, k) => (c.sheet < 0 && meets(c.group, s.group) && (c.probes || ((s.closed || s.over) && lies(s.group, c.group))) ? k : -1)).filter((k) => k >= 0));

  const sides = model.sheets.map((sheet, s) => {
    const drawn = clusters.filter((c) => c.sheet === s).flatMap((c) => Array.from({ length: c.to - c.from }, (_, i) => Math.abs(offsets[(c.from + i) * 6])));
    drawn.sort((a, b) => a - b);
    const half = Math.max(SHEET_HALF, drawn[Math.floor(drawn.length * THICK)] ?? 0);
    const side = new Float64Array(count);
    const allowed = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      if (!onCloth[i]) continue;
      const p = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]];
      let h = Infinity;
      for (let t = 0; t < sheet.tris.length; t += 3) {
        if (!projectTriangle(rest, sheet.tris[t] * 3, sheet.tris[t + 1] * 3, sheet.tris[t + 2] * 3, p[0], p[1], p[2], sheet.sign)) continue;
        if (Math.abs(PROJECTION[0]) < Math.abs(h)) h = PROJECTION[0];
      }
      const near = Math.abs(h) < 0.08;
      side[i] = near ? Math.sign(h) || 1 : 1;
      const keeps = half + MARGIN + (i >= probing ? finger : 0);
      allowed[i] = near ? Math.min(keeps, Math.abs(h)) : keeps;
    }
    return { side, allowed };
  });

  return {
    segments,
    fields,
    clusters,
    partners,
    layered,
    sides,
    count,
    ids: Int32Array.from(ids),
    weights: Float64Array.from(weights),
    offsets: Float64Array.from(offsets),
    swings: Int32Array.from(swings),
    boneAnchor: Int32Array.from(boneAnchor),
    boneWeight: Float64Array.from(boneWeight),
    boneLocal: Float64Array.from(boneLocal),
    rest: Float64Array.from(points),
  };
}

export function createSurfaceState(model, surfaces) {
  const nf = surfaces.fields.length;
  const room = surfaces.count * MAX_PAIRS;
  return {
    swing: new Float64Array(surfaces.segments.length * 4),
    quat: new Float64Array(nf * 4),
    at: new Float64Array(nf * 3),
    pivot: new Float64Array(nf * 3),
    centre: new Float64Array(nf * 3),
    extent: new Float64Array(nf * 3),
    world: new Float64Array(surfaces.count * 3),
    bounds: new Float64Array(model.sheets.length * 6),
    spans: model.sheets.map((s) => new Float64Array((s.closed ? s.cols : s.cols - 1) * 6)),
    limits: surfaces.clusters.map((c, n) => new Float32Array((c.to - c.from) * surfaces.partners[n].length).fill(NaN)),
    pairPoint: new Int32Array(room),
    pairField: new Int32Array(room),
    pairLimit: new Float64Array(room),
    first: new Int32Array(surfaces.clusters.length + 1),
    sheet: new Int32Array(surfaces.count * NEAR_SHEETS * 2),
    sheetCount: new Uint8Array(surfaces.count),
    push: new Float64Array(model.count * 3),
    move: new Float64Array(model.count * 3),
    weight: new Float64Array(model.count),
  };
}

function place(state) {
  const { model, x, sub, surfaces, surface } = state;
  const { swing, quat, at, pivot, centre } = surface;
  const { segments, fields } = surfaces;
  for (let n = 0; n < segments.length; n++) {
    const { p0, p1, anchor } = segments[n];
    const p = p0 * 3, q = p1 * 3;
    rotate(V, 0, sub.quat, anchor * 4, model.rest[q] - model.rest[p], model.rest[q + 1] - model.rest[p + 1], model.rest[q + 2] - model.rest[p + 2]);
    quatBetween(D, 0, V[0], V[1], V[2], x[q] - x[p], x[q + 1] - x[p + 1], x[q + 2] - x[p + 2]);
    quatMultiply(swing, n * 4, D, 0, sub.quat, anchor * 4);
  }
  for (let k = 0; k < fields.length; k++) {
    const f = fields[k];
    if (f.segment < 0) {
      const a = f.anchor;
      for (let d = 0; d < 4; d++) quat[k * 4 + d] = sub.quat[a * 4 + d];
      for (let d = 0; d < 3; d++) {
        at[k * 3 + d] = sub.pos[a * 3 + d];
        pivot[k * 3 + d] = model.anchorRest[a * 3 + d];
      }
    } else {
      for (let d = 0; d < 4; d++) quat[k * 4 + d] = swing[f.segment * 4 + d];
      for (let d = 0; d < 3; d++) {
        at[k * 3 + d] = x[f.p0 * 3 + d];
        pivot[k * 3 + d] = model.rest[f.p0 * 3 + d];
      }
    }
    const c = f.field.centre;
    rotate(V, 0, quat, k * 4, c[0] - pivot[k * 3], c[1] - pivot[k * 3 + 1], c[2] - pivot[k * 3 + 2]);
    for (let d = 0; d < 3; d++) centre[k * 3 + d] = at[k * 3 + d] + V[d];
  }
}

function extents(state) {
  const { surfaces, surface } = state;
  const { quat, extent } = surface;
  for (let k = 0; k < surfaces.fields.length; k++) {
    const size = surfaces.fields[k].field.size;
    const hx = ((size[0] - 1) * CELL) / 2, hy = ((size[1] - 1) * CELL) / 2, hz = ((size[2] - 1) * CELL) / 2;
    const x = quat[k * 4], y = quat[k * 4 + 1], z = quat[k * 4 + 2], w = quat[k * 4 + 3];
    extent[k * 3] = Math.abs(1 - 2 * (y * y + z * z)) * hx + Math.abs(2 * (x * y - z * w)) * hy + Math.abs(2 * (x * z + y * w)) * hz;
    extent[k * 3 + 1] = Math.abs(2 * (x * y + z * w)) * hx + Math.abs(1 - 2 * (x * x + z * z)) * hy + Math.abs(2 * (y * z - x * w)) * hz;
    extent[k * 3 + 2] = Math.abs(2 * (x * z - y * w)) * hx + Math.abs(2 * (y * z + x * w)) * hy + Math.abs(1 - 2 * (x * x + y * y)) * hz;
  }
}

function into(surface, k, x, y, z) {
  const { quat, at, pivot } = surface;
  const qx = -quat[k * 4], qy = -quat[k * 4 + 1], qz = -quat[k * 4 + 2], qw = quat[k * 4 + 3];
  const vx = x - at[k * 3], vy = y - at[k * 3 + 1], vz = z - at[k * 3 + 2];
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
  W[0] = vx + qw * tx + qy * tz - qz * ty + pivot[k * 3];
  W[1] = vy + qw * ty + qz * tx - qx * tz + pivot[k * 3 + 1];
  W[2] = vz + qw * tz + qx * ty - qy * tx + pivot[k * 3 + 2];
}

const P = new Float64Array(3);

function locate(state, i, sheet) {
  const { x, surfaces, surface, sub } = state;
  const { ids, weights, offsets } = surfaces;
  const a = ids[i * 4] * 3, b = ids[i * 4 + 1] * 3, c = ids[i * 4 + 2] * 3, d = ids[i * 4 + 3] * 3;
  const u = weights[i * 4], v = weights[i * 4 + 1], w = weights[i * 4 + 2], t = weights[i * 4 + 3];
  P[0] = x[a] * u + x[b] * v + x[c] * w + x[d] * t;
  P[1] = x[a + 1] * u + x[b + 1] * v + x[c + 1] * w + x[d + 1] * t;
  P[2] = x[a + 2] * u + x[b + 2] * v + x[c + 2] * w + x[d + 2] * t;
  if (sheet >= 0) {
    const e1x = x[b] - x[a], e1y = x[b + 1] - x[a + 1], e1z = x[b + 2] - x[a + 2];
    const e2x = x[c] - x[a], e2y = x[c + 1] - x[a + 1], e2z = x[c + 2] - x[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const s = (offsets[i * 6] * state.model.sheets[sheet].sign) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
    P[0] += nx * s;
    P[1] += ny * s;
    P[2] += nz * s;
    return;
  }
  const { swings, boneAnchor, boneWeight, boneLocal } = surfaces;
  for (let n = 0; n < 2; n++) {
    const s = swings[i * 2 + n];
    if (s < 0) break;
    rotate(V, 0, surface.swing, s * 4, offsets[i * 6 + n * 3], offsets[i * 6 + n * 3 + 1], offsets[i * 6 + n * 3 + 2]);
    P[0] += V[0];
    P[1] += V[1];
    P[2] += V[2];
  }
  const anchor = boneAnchor[i];
  if (anchor < 0) return;
  rotate(V, 0, sub.quat, anchor * 4, boneLocal[i * 3], boneLocal[i * 3 + 1], boneLocal[i * 3 + 2]);
  const share = boneWeight[i];
  P[0] += sub.pos[anchor * 3] * share + V[0];
  P[1] += sub.pos[anchor * 3 + 1] * share + V[1];
  P[2] += sub.pos[anchor * 3 + 2] * share + V[2];
}

function sheetBounds(state) {
  const { model, boxes, surface } = state;
  const { bounds, spans } = surface;
  for (let s = 0; s < model.sheets.length; s++) {
    const box = boxes[s];
    const span = spans[s];
    const per = (box.length / span.length) * 6;
    const o = s * 6;
    for (let d = 0; d < 3; d++) {
      let lo = Infinity, hi = -Infinity;
      for (let c = 0; c * 6 < span.length; c++) {
        let low = Infinity, high = -Infinity;
        for (let t = c * per; t < (c + 1) * per; t += 6) {
          if (box[t + d] < low) low = box[t + d];
          if (box[t + 3 + d] > high) high = box[t + 3 + d];
        }
        span[c * 6 + d] = low + SHRINK;
        span[c * 6 + 3 + d] = high - SHRINK;
        if (low < lo) lo = low;
        if (high > hi) hi = high;
      }
      bounds[o + d] = lo + SHRINK;
      bounds[o + 3 + d] = hi - SHRINK;
    }
  }
}

function overSheets(state, i, sheets, probe) {
  const { model, x, boxes, surface, surfaces } = state;
  const { world, bounds, spans } = surface;
  const px = world[i * 3], py = world[i * 3 + 1], pz = world[i * 3 + 2];
  let found = 0;
  for (let n = 0; n < sheets.length && found < NEAR_SHEETS; n++) {
    const s = sheets[n];
    const o6 = s * 6;
    if (px < bounds[o6] || py < bounds[o6 + 1] || pz < bounds[o6 + 2] || px > bounds[o6 + 3] || py > bounds[o6 + 4] || pz > bounds[o6 + 5]) continue;
    const sheet = model.sheets[s];
    const box = boxes[s];
    const span = spans[s];
    const per = (sheet.tris.length / span.length) * 6;
    let best = SHEET_DEPTH, tri = -1;
    for (let c = 0; c * 6 < span.length; c++) {
      const k = c * 6;
      if (px < span[k] || py < span[k + 1] || pz < span[k + 2] || px > span[k + 3] || py > span[k + 4] || pz > span[k + 5]) continue;
      for (let t = c * per; t < (c + 1) * per; t += 3) {
        const o = t * 2;
        if (px < box[o] + SHRINK || py < box[o + 1] + SHRINK || pz < box[o + 2] + SHRINK || px > box[o + 3] - SHRINK || py > box[o + 4] - SHRINK || pz > box[o + 5] - SHRINK) continue;
        if (!projectTriangle(x, sheet.tris[t] * 3, sheet.tris[t + 1] * 3, sheet.tris[t + 2] * 3, px, py, pz, sheet.sign, 0.1)) continue;
        if (Math.abs(PROJECTION[0]) < best) {
          best = Math.abs(PROJECTION[0]);
          tri = t;
        }
      }
    }
    if (tri < 0) continue;
    if (!probe) {
      if (surfaces.sides[s].side[i] < 0) continue;
      projectTriangle(x, sheet.tris[tri] * 3, sheet.tris[tri + 1] * 3, sheet.tris[tri + 2] * 3, px, py, pz, sheet.sign, 0.1);
      if (PROJECTION[0] > surfaces.sides[s].allowed[i] + CLEAR) continue;
    }
    surface.sheet[(i * NEAR_SHEETS + found) * 2] = s;
    surface.sheet[(i * NEAR_SHEETS + found) * 2 + 1] = tri;
    found++;
  }
  surface.sheetCount[i] = found;
}

const BOX = new Float64Array(6);

export function findSurfaces(state) {
  const { surfaces, surface } = state;
  place(state);
  extents(state);
  const { fields, clusters, partners, layered } = surfaces;
  const { pairPoint, pairField, pairLimit, first, limits, centre, extent, world } = surface;
  sheetBounds(state);
  let count = 0;
  for (let n = 0; n < clusters.length; n++) {
    const c = clusters[n];
    first[n] = count;
    BOX[0] = BOX[1] = BOX[2] = Infinity;
    BOX[3] = BOX[4] = BOX[5] = -Infinity;
    for (let i = c.from; i < c.to; i++) {
      locate(state, i, c.sheet);
      for (let d = 0; d < 3; d++) {
        world[i * 3 + d] = P[d];
        if (P[d] < BOX[d]) BOX[d] = P[d];
        if (P[d] > BOX[d + 3]) BOX[d + 3] = P[d];
      }
    }
    const list = partners[n];
    const table = limits[n];
    for (let s = 0; s < list.length; s++) {
      const k = list[s];
      const cx = centre[k * 3], cy = centre[k * 3 + 1], cz = centre[k * 3 + 2];
      const ex = extent[k * 3], ey = extent[k * 3 + 1], ez = extent[k * 3 + 2];
      if (BOX[0] > cx + ex || BOX[3] < cx - ex || BOX[1] > cy + ey || BOX[4] < cy - ey || BOX[2] > cz + ez || BOX[5] < cz - ez) continue;
      const field = fields[k].field;
      for (let i = c.from; i < c.to; i++) {
        const px = world[i * 3], py = world[i * 3 + 1], pz = world[i * 3 + 2];
        if (Math.abs(px - cx) > ex || Math.abs(py - cy) > ey || Math.abs(pz - cz) > ez) continue;
        const cell = (i - c.from) * list.length + s;
        let limit = table[cell];
        if (limit !== limit) {
          const r = surfaces.rest;
          limit = sample(field, r[i * 3], r[i * 3 + 1], r[i * 3 + 2], MARGIN) ? SAMPLE[0] : MARGIN;
          table[cell] = limit;
        }
        if (limit <= -BAND * 0.9 || count === pairPoint.length) continue;
        into(surface, k, px, py, pz);
        if (!sample(field, W[0], W[1], W[2], Math.min(BAND * 0.99, limit + NEAR_ENOUGH))) continue;
        pairPoint[count] = i;
        pairField[count] = k;
        pairLimit[count] = limit;
        count++;
      }
    }

    const sheets = layered[n];
    if (!sheets.length) continue;
    for (let i = c.from; i < c.to; i++) overSheets(state, i, sheets, c.probes);
  }
  first[clusters.length] = count;
}

const OTHER_IDS = new Int32Array(4);
const OTHER_WEIGHTS = new Float64Array(4);

function share(state, i, depth, nx, ny, nz, other, mx, my, mz) {
  const { invMass, surface } = state;
  const { ids, weights } = state.surfaces;
  let denom = 0, heaviest = 0;
  for (let j = 0; j < 4; j++) {
    const w = weights[i * 4 + j];
    if (!w) continue;
    const m = invMass[ids[i * 4 + j]];
    denom += m * w * w;
    if (m * w > heaviest) heaviest = m * w;
  }
  if (other) for (let j = 0; j < 4; j++) denom += invMass[OTHER_IDS[j]] * OTHER_WEIGHTS[j] * OTHER_WEIGHTS[j];
  denom = Math.max(denom, 0.4 * heaviest);
  if (denom <= 0) return;
  const lambda = depth / denom;
  for (let j = 0; j < 4; j++) {
    const p = ids[i * 4 + j];
    note(surface, p, invMass[p] * weights[i * 4 + j] * lambda, nx, ny, nz, mx, my, mz);
  }
  if (other) for (let j = 0; j < 4; j++) note(surface, OTHER_IDS[j], -invMass[OTHER_IDS[j]] * OTHER_WEIGHTS[j] * lambda, nx, ny, nz, mx, my, mz);
}

function note(surface, i, amount, nx, ny, nz, mx, my, mz) {
  const size = Math.abs(amount);
  if (!(size > 0)) return;
  const { push, move, weight } = surface;
  const k = i * 3;
  push[k] += nx * amount * size;
  push[k + 1] += ny * amount * size;
  push[k + 2] += nz * amount * size;
  move[k] += mx * size;
  move[k + 1] += my * size;
  move[k + 2] += mz * size;
  weight[i] += size;
}

function against(state, i, k, limit, cloth) {
  const { x, xp, surfaces, surface, delta } = state;
  const f = surfaces.fields[k];
  const px = P[0], py = P[1], pz = P[2];
  into(surface, k, px, py, pz);
  if (!sample(f.field, W[0], W[1], W[2], limit)) return;
  const depth = Math.min(MAX_PUSH, limit - SAMPLE[0]);
  rotate(W, 0, surface.quat, k * 4, SAMPLE[1], SAMPLE[2], SAMPLE[3]);
  let nx = W[0], ny = W[1], nz = W[2];
  if (cloth && f.hooks && ny > HOOK) return;
  if (nx === 0 && ny === 0 && nz === 0) {
    const { goal } = state;
    const a = surfaces.ids[i * 4] * 3, b = surfaces.ids[i * 4 + 1] * 3;
    nx = (goal[a] + goal[b]) / 2 - px;
    ny = (goal[a + 1] + goal[b + 1]) / 2 - py;
    nz = (goal[a + 2] + goal[b + 2]) / 2 - pz;
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-6) return;
    nx /= l;
    ny /= l;
    nz /= l;
  }
  if (f.p0 < 0) {
    const a = f.anchor;
    rotate(V, 0, delta.quat, a * 4, px, py, pz);
    share(state, i, depth, nx, ny, nz, false, V[0] + delta.pos[a * 3] - px, V[1] + delta.pos[a * 3 + 1] - py, V[2] + delta.pos[a * 3 + 2] - pz);
    return;
  }
  const p = f.p0 * 3, q = f.p1 * 3;
  const ex = x[q] - x[p], ey = x[q + 1] - x[p + 1], ez = x[q + 2] - x[p + 2];
  const t = Math.min(1, Math.max(0, ((px - x[p]) * ex + (py - x[p + 1]) * ey + (pz - x[p + 2]) * ez) / (ex * ex + ey * ey + ez * ez || 1)));
  OTHER_IDS[0] = OTHER_IDS[2] = OTHER_IDS[3] = f.p0;
  OTHER_IDS[1] = f.p1;
  OTHER_WEIGHTS[0] = 1 - t;
  OTHER_WEIGHTS[1] = t;
  OTHER_WEIGHTS[2] = OTHER_WEIGHTS[3] = 0;
  share(
    state, i, depth, nx, ny, nz, true,
    (x[p] - xp[p]) * (1 - t) + (x[q] - xp[q]) * t,
    (x[p + 1] - xp[p + 1]) * (1 - t) + (x[q + 1] - xp[q + 1]) * t,
    (x[p + 2] - xp[p + 2]) * (1 - t) + (x[q + 2] - xp[q + 2]) * t,
  );
}

function onSheets(state, i, probe) {
  const { model, x, xp, surfaces, surface, lost, delta } = state;
  const { sides } = surfaces;
  let mx = 0, my = 0, mz = 0;
  if (probe) {
    const a = surfaces.boneAnchor[i];
    rotate(V, 0, delta.quat, a * 4, P[0], P[1], P[2]);
    mx = V[0] + delta.pos[a * 3] - P[0];
    my = V[1] + delta.pos[a * 3 + 1] - P[1];
    mz = V[2] + delta.pos[a * 3 + 2] - P[2];
  }
  for (let e = 0; e < surface.sheetCount[i]; e++) {
    const s = surface.sheet[(i * NEAR_SHEETS + e) * 2];
    const t = surface.sheet[(i * NEAR_SHEETS + e) * 2 + 1];
    const sheet = model.sheets[s];
    const i0 = sheet.tris[t], i1 = sheet.tris[t + 1], i2 = sheet.tris[t + 2];
    if (lost[i0] || lost[i1] || lost[i2]) continue;
    if (!projectTriangle(x, i0 * 3, i1 * 3, i2 * 3, P[0], P[1], P[2], sheet.sign * sides[s].side[i])) continue;
    const h = PROJECTION[0];
    const limit = sides[s].allowed[i];
    if (h >= limit || h < -SHEET_DEPTH) continue;
    const u = PROJECTION[1], v = PROJECTION[2], w = PROJECTION[3];
    OTHER_IDS[0] = i0;
    OTHER_IDS[1] = i1;
    OTHER_IDS[2] = OTHER_IDS[3] = i2;
    OTHER_WEIGHTS[0] = u;
    OTHER_WEIGHTS[1] = v;
    OTHER_WEIGHTS[2] = w;
    OTHER_WEIGHTS[3] = 0;
    if (probe) {
      share(state, i, Math.min(MAX_PUSH, limit - h), PROJECTION[4], PROJECTION[5], PROJECTION[6], true, mx, my, mz);
      continue;
    }
    const p = i0 * 3, q = i1 * 3, r = i2 * 3;
    share(
      state, i, Math.min(MAX_PUSH, limit - h), PROJECTION[4], PROJECTION[5], PROJECTION[6], false,
      (x[p] - xp[p]) * u + (x[q] - xp[q]) * v + (x[r] - xp[r]) * w,
      (x[p + 1] - xp[p + 1]) * u + (x[q + 1] - xp[q + 1]) * v + (x[r + 1] - xp[r + 1]) * w,
      (x[p + 2] - xp[p + 2]) * u + (x[q + 2] - xp[q + 2]) * v + (x[r + 2] - xp[r + 2]) * w,
    );
  }
}

export function collideSurfaces(state) {
  const { model, x, xp, surfaces, surface, lost, invMass } = state;
  place(state);
  const { clusters, layered, ids } = surfaces;
  const { pairPoint, pairField, pairLimit, first, sheetCount } = surface;
  for (let n = 0; n < clusters.length; n++) {
    const c = clusters[n];
    const sheets = layered[n].length > 0;
    if (first[n] === first[n + 1] && !sheets) continue;
    let last = -1;
    for (let e = first[n]; e < first[n + 1]; e++) {
      const i = pairPoint[e];
      if (i !== last) {
        if (c.sheet >= 0 && (lost[ids[i * 4]] || lost[ids[i * 4 + 1]] || lost[ids[i * 4 + 2]])) continue;
        locate(state, i, c.sheet);
        last = i;
      }
      against(state, i, pairField[e], pairLimit[e], c.sheet >= 0);
    }
    if (!sheets) continue;
    for (let i = c.from; i < c.to; i++) {
      if (!sheetCount[i]) continue;
      locate(state, i, c.sheet);
      onSheets(state, i, c.probes);
    }
  }

  const { push, move, weight } = surface;
  for (let i = 0; i < model.count; i++) {
    const w = weight[i];
    if (!w) continue;
    weight[i] = 0;
    const k = i * 3;
    const dx = push[k] / w, dy = push[k + 1] / w, dz = push[k + 2] / w;
    const cx = move[k] / w, cy = move[k + 1] / w, cz = move[k + 2] / w;
    push[k] = push[k + 1] = push[k + 2] = 0;
    move[k] = move[k + 1] = move[k + 2] = 0;
    if (!invMass[i]) continue;
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (l < 1e-7) continue;
    x[k] += dx;
    x[k + 1] += dy;
    x[k + 2] += dz;
    const nx = dx / l, ny = dy / l, nz = dz / l;
    xp[k] += dx;
    xp[k + 1] += dy;
    xp[k + 2] += dz;
    const towards = (x[k] - xp[k] - cx) * nx + (x[k + 1] - xp[k + 1] - cy) * ny + (x[k + 2] - xp[k + 2] - cz) * nz;
    if (towards < 0) {
      xp[k] += nx * towards;
      xp[k + 1] += ny * towards;
      xp[k + 2] += nz * towards;
    }
  }
}
