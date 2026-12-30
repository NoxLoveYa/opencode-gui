import { keepLength } from './dynamics.js';
import { quatDivide, rotate } from './math.js';

const V = new Float64Array(3);
const Q = new Float64Array(4);
const UNIT = new Float64Array([0, 0, 0, 1]);

const MAX_PUSH = 0.012;
const BLOCKED = 0.9;
const NEAR = 0.25;

export function buildGuard(model, solids) {
  const rules = model.rig.spec.behind;
  if (!rules) return null;
  const { rest, chains, chainStart, chainCount, rig } = model;
  const group = model.groups.indexOf(rules.group);
  const particle = ([name, n]) => {
    const c = chains.findIndex((chain) => chain.name === name);
    if (c < 0) throw new Error(`guard: unknown chain ${name}`);
    return chainStart[c] + n;
  };

  const wings = rules.wings.map((w) => {
    const anchor = model.anchorNames.indexOf(w.anchor);
    const corners = w.corners.map((p) => {
      if (p.rides) return { i: particle(p.rides), at: p.at };
      return typeof p[0] === 'string' ? { i: particle(p), at: null } : { i: -1, at: p };
    });
    const control = corners.filter((o) => !o.at).map((o) => o.i);
    const origin = [0, 1, 2].map((d) => rest[control[0] * 3 + d]);
    const tip = particle(w.tip);
    const span = Math.hypot(rest[tip * 3] - origin[0], rest[tip * 3 + 2] - origin[2]);
    const sx = (rest[tip * 3] - origin[0]) / span, sz = (rest[tip * 3 + 2] - origin[2]) / span;
    const flip = sx > 0 ? 1 : -1;
    return { anchor, corners, control, outline: w.outline, faces: w.faces, origin, sx, sz, nx: sz * flip, nz: -sx * flip, side: Math.sign(origin[0]), chains: [...new Set(control.map((i) => model.chain[i]))] };
  });

  const points = [];
  for (let c = 0; c < chains.length; c++) {
    if (model.group[chainStart[c]] === group) for (let i = chainStart[c] + 1; i < chainStart[c] + chainCount[c]; i++) points.push(i);
  }

  const guard = {
    wings,
    points: Int32Array.from(points),
    chains: chains.map((_, c) => c).filter((c) => model.group[chainStart[c]] === group),
    rim: rules.rim,
    fade: rules.fade,
    drop: rules.drop,
    give: rules.give,
    lift: rules.lift,
    inward: rules.inward,
    fresh: true,
    keep: new Float64Array(wings.length * points.length),
    middle: new Float64Array(wings.length * points.length),
    belly: rules.belly,
    rest,
    asked: wings.map((w) => new Float64Array(w.control.length)),
    now: wings.map((w) => new Float64Array(w.corners.length * 3)),
    before: wings.map((w) => new Float64Array(w.corners.length * 3)),
    modelled: wings.map((w) => new Float64Array(w.corners.length * 3)),
    furthest: new Float64Array(wings.length),
  };

  const thick = wings.map(() => new Float64Array(model.count));
  const boneSegment = new Map(chains.flatMap((chain, c) => chain.bones.map((b, n) => [rig.index[b], [c, Math.min(n, chain.points.length - 2)]])));
  for (const s of solids?.segments ?? []) {
    if (s.group !== rules.group) continue;
    for (let v = 0; v < s.skin.length; v++) {
      const p = [s.points[v * 3], s.points[v * 3 + 1], s.points[v * 3 + 2]];
      for (const [bone, weight] of s.skin[v]) {
        const on = boneSegment.get(bone);
        if (!on || weight < 0.2 || model.group[chainStart[on[0]]] !== group) continue;
        const a = chainStart[on[0]] + on[1], b = a + 1;
        const ab = [0, 1, 2].map((d) => rest[b * 3 + d] - rest[a * 3 + d]);
        const l = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2] || 1;
        const t = Math.min(1, Math.max(0, [0, 1, 2].reduce((sum, d) => sum + (p[d] - rest[a * 3 + d]) * ab[d], 0) / l));
        wings.forEach((w, n) => {
          const reach = (rest[a * 3] + ab[0] * t - p[0]) * w.nx + (rest[a * 3 + 2] + ab[2] * t - p[2]) * w.nz;
          thick[n][a] = Math.max(thick[n][a], reach);
          thick[n][b] = Math.max(thick[n][b], reach);
        });
      }
    }
  }

  wings.forEach((w, n) => {
    layOut(guard, n, (i, out) => out.set(rest.subarray(i * 3, i * 3 + 3)), (p, out) => out.set(p));
    guard.modelled[n].set(guard.now[n]);
    const keep = (x, y, z, reach) => {
      const air = height(w, x, z) - surfaceAt(guard, n, along(w, x, z), y - w.origin[1]);
      return Math.min(air, y - w.origin[1] < rules.low ? rules.most : Infinity, reach + rules.margin);
    };
    points.forEach((i, k) => {
      const o = i * 3, q = o - 3;
      guard.keep[n * points.length + k] = keep(rest[o], rest[o + 1], rest[o + 2], thick[n][i]);
      guard.middle[n * points.length + k] = keep((rest[o] + rest[q]) / 2, (rest[o + 1] + rest[q + 1]) / 2, (rest[o + 2] + rest[q + 2]) / 2, (thick[n][i] + thick[n][i - 1]) / 2);
    });
  });
  return guard;
}

const along = (w, x, z) => (x - w.origin[0]) * w.sx + (z - w.origin[2]) * w.sz;
const height = (w, x, z) => (x - w.origin[0]) * w.nx + (z - w.origin[2]) * w.nz;

const P = new Float64Array(3);

function layOut(guard, n, at, fixed) {
  const w = guard.wings[n];
  const now = guard.now[n];
  let furthest = -Infinity;
  w.corners.forEach((o, k) => {
    if (o.i < 0) fixed(o.at, P);
    else at(o.i, P);
    if (o.i >= 0 && o.at) {
      for (let d = 0; d < 3; d++) P[d] += o.at[d] - guard.rest[o.i * 3 + d];
    }
    now[k * 3] = along(w, P[0], P[2]);
    now[k * 3 + 1] = P[1] - w.origin[1];
    now[k * 3 + 2] = height(w, P[0], P[2]);
    furthest = Math.max(furthest, now[k * 3 + 2]);
  });
  guard.furthest[n] = furthest + guard.belly;
}

let beyond = 0;

function facet(w, v, s, t) {
  const { outline, faces } = w;
  let inside = false;
  let nearest = Infinity;
  let edge = 0;
  for (let n = 0, m = outline.length - 1; n < outline.length; m = n++) {
    const a = outline[n] * 3, b = outline[m] * 3;
    const ax = v[a], ay = v[a + 1], bx = v[b], by = v[b + 1];
    if (ay > t !== by > t && s < ((bx - ax) * (t - ay)) / (by - ay) + ax) inside = !inside;
    const ex = bx - ax, ey = by - ay;
    const k = Math.min(1, Math.max(0, ((s - ax) * ex + (t - ay) * ey) / (ex * ex + ey * ey || 1)));
    const d = (s - ax - ex * k) ** 2 + (t - ay - ey * k) ** 2;
    if (d < nearest) {
      nearest = d;
      edge = v[a + 2] + (v[b + 2] - v[a + 2]) * k;
    }
  }
  beyond = inside ? 0 : Math.sqrt(nearest);
  if (!inside) return edge;
  for (const [i, j, k] of faces) {
    const a = i * 3, b = j * 3, c = k * 3;
    const e1x = v[b] - v[a], e1y = v[b + 1] - v[a + 1], e2x = v[c] - v[a], e2y = v[c + 1] - v[a + 1];
    const area = e1x * e2y - e1y * e2x;
    if (Math.abs(area) < 1e-9) continue;
    const u = ((s - v[a]) * e2y - (t - v[a + 1]) * e2x) / area;
    const q = ((t - v[a + 1]) * e1x - (s - v[a]) * e1y) / area;
    if (u >= -1e-6 && q >= -1e-6 && u + q <= 1 + 1e-6) return v[a + 2] + (v[b + 2] - v[a + 2]) * u + (v[c + 2] - v[a + 2]) * q;
  }
  return edge;
}

function surfaceAt(guard, n, s, t) {
  const h = facet(guard.wings[n], guard.now[n], s, t) + guard.belly;
  const k = Math.min(1, Math.max(0, beyond - guard.rim) / guard.fade);
  return h - guard.drop * k * k * (3 - 2 * k);
}

function local(state, frame, anchor, x, y, z, out) {
  quatDivide(Q, 0, frame.quat, anchor * 4, UNIT, 0);
  rotate(out, 0, Q, 0, x - frame.pos[anchor * 3], y - frame.pos[anchor * 3 + 1], z - frame.pos[anchor * 3 + 2]);
  const rest = state.model.anchorRest;
  out[0] += rest[anchor * 3];
  out[1] += rest[anchor * 3 + 1];
  out[2] += rest[anchor * 3 + 2];
}

const LOCAL = new Float64Array(3);
const NORMAL = new Float64Array(3);
const SHARE = new Float64Array(8);

export function keepBehind(state) {
  const { model, x, sub } = state;
  const guard = state.behind;
  const { wings, points } = guard;
  wings.forEach((w, n) => {
    guard.before[n].set(guard.now[n]);
    layOut(
      guard, n,
      (i, out) => local(state, sub, w.anchor, x[i * 3], x[i * 3 + 1], x[i * 3 + 2], out),
      (p, out) => out.set(p),
    );
    if (guard.fresh) guard.before[n].set(guard.now[n]);
  });
  guard.fresh = false;
  for (const asked of guard.asked) asked.fill(0);

  let k = 0;
  for (const c of guard.chains) {
    const start = model.chainStart[c];
    for (let i = start + 1; i < start + model.chainCount[c]; i++, k++) {
      const o = i * 3;
      keepLength(state, i, 0.9);
      for (let n = 0; n < wings.length; n++) {
        const w = wings[n];
        if (model.rest[o] * w.side < -0.02) continue;
        for (let half = 0; half < 2; half++) {
          const up = half ? o - 3 : o;
          local(state, sub, w.anchor, (x[o] + x[up]) / 2, (x[o + 1] + x[up + 1]) / 2, (x[o + 2] + x[up + 2]) / 2, LOCAL);
          const h = height(w, LOCAL[0], LOCAL[2]);
          const keep = (half ? guard.middle : guard.keep)[n * points.length + k];
          if (h >= guard.furthest[n] + keep) continue;
          const s = along(w, LOCAL[0], LOCAL[2]), t = LOCAL[1] - w.origin[1];
          const depth = surfaceAt(guard, n, s, t) + keep - h;
          if (depth <= 0) continue;
          putBack(state, guard, n, i, Math.min(MAX_PUSH, depth * (half + 1)), s, t);
        }
      }
    }
  }

  wings.forEach((w, n) => {
    giveWay(state, guard, n);
    holdDown(state, guard, w);
  });

  for (const w of wings) {
    for (const c of w.chains) {
      const start = model.chainStart[c];
      if (model.chainParentChain[c] >= 0) continue;
      for (let i = start + 1; i < start + model.chainCount[c]; i++) keepLength(state, i, 0.9);
    }
  }
}

function giveWay(state, guard, n) {
  const { x, xp, sub } = state;
  const w = guard.wings[n];
  rotate(NORMAL, 0, sub.quat, w.anchor * 4, w.nx, 0, w.nz);
  w.control.forEach((i, j) => {
    const move = guard.asked[n][j];
    if (!move) return;
    const k = i * 3;
    let going = 0;
    for (let d = 0; d < 3; d++) {
      x[k + d] -= NORMAL[d] * move;
      xp[k + d] -= NORMAL[d] * move;
      going += (x[k + d] - xp[k + d]) * NORMAL[d];
    }
    if (going > 0) for (let d = 0; d < 3; d++) xp[k + d] += NORMAL[d] * going;
  });
}

function holdDown(state, guard, w) {
  const { model, x, xp, sub, invMass } = state;
  rotate(NORMAL, 0, sub.quat, w.anchor * 4, 0, 1, 0);
  for (const i of w.control) {
    if (!invMass[i]) continue;
    const k = i * 3;
    local(state, sub, w.anchor, x[k], x[k + 1], x[k + 2], P);
    const over = Math.min(MAX_PUSH, P[1] - model.rest[k + 1] - guard.lift);
    if (over <= 0) continue;
    let rising = 0;
    for (let d = 0; d < 3; d++) {
      x[k + d] -= NORMAL[d] * over;
      xp[k + d] -= NORMAL[d] * over;
      rising += (x[k + d] - xp[k + d]) * NORMAL[d];
    }
    if (rising > 0) for (let d = 0; d < 3; d++) xp[k + d] += NORMAL[d] * rising;
  }
}

function putBack(state, guard, n, i, depth, s, t) {
  const { model, x, xp, sub, delta, invMass } = state;
  const w = guard.wings[n];
  const dx = w.nx * guard.inward;
  rotate(NORMAL, 0, sub.quat, w.anchor * 4, dx, 0, w.nz);
  const length2 = Math.hypot(dx, w.nz);
  const nx = NORMAL[0] / length2, ny = NORMAL[1] / length2, nz = NORMAL[2] / length2;
  depth *= length2 / (dx * w.nx + w.nz * w.nz);

  const out0 = facet(w, guard.now[n], s, t);
  const past = Math.max(0, out0 - facet(w, guard.modelled[n], s, t));
  const give = guard.give + (BLOCKED - guard.give) * Math.min(1, past / depth);
  let total = 0;
  for (let j = 0; j < w.control.length; j++) {
    const p = w.control[j] * 3;
    let near = 0;
    if (invMass[w.control[j]]) {
      local(state, sub, w.anchor, x[p], x[p + 1], x[p + 2], P);
      const d = (along(w, P[0], P[2]) - s) ** 2 + (P[1] - w.origin[1] - t) ** 2;
      near = Math.max(0, 1 - Math.sqrt(d) / NEAR) ** 2;
    }
    SHARE[j] = near;
    total += near;
  }
  for (let j = 0; total && j < w.control.length; j++) guard.asked[n][j] = Math.max(guard.asked[n][j], (depth * give * SHARE[j]) / total);

  const o = i * 3, q = o - 3;
  const move = depth * (1 - guard.give);
  const a = w.anchor;
  rotate(V, 0, delta.quat, a * 4, x[o], x[o + 1], x[o + 2]);
  const carried = (V[0] + delta.pos[a * 3] - x[o]) * nx + (V[1] + delta.pos[a * 3 + 1] - x[o + 1]) * ny + (V[2] + delta.pos[a * 3 + 2] - x[o + 2]) * nz;
  const swung = out0 - facet(w, guard.before[n], s, t);

  let px = x[o] + nx * move, py = x[o + 1] + ny * move, pz = x[o + 2] + nz * move;
  const length = model.length[i];
  const vx = px - x[q], vy = py - x[q + 1], vz = pz - x[q + 2];
  const out = Math.min(length, Math.max(-length, vx * nx + vy * ny + vz * nz));
  const tx = vx - nx * (vx * nx + vy * ny + vz * nz), ty = vy - ny * (vx * nx + vy * ny + vz * nz), tz = vz - nz * (vx * nx + vy * ny + vz * nz);
  const flat = Math.sqrt(tx * tx + ty * ty + tz * tz);
  const reach = Math.sqrt(length * length - out * out);
  if (flat > 1e-9) {
    px = x[q] + nx * out + (tx / flat) * reach;
    py = x[q + 1] + ny * out + (ty / flat) * reach;
    pz = x[q + 2] + nz * out + (tz / flat) * reach;
  }

  xp[o] += px - x[o];
  xp[o + 1] += py - x[o + 1];
  xp[o + 2] += pz - x[o + 2];
  x[o] = px;
  x[o + 1] = py;
  x[o + 2] = pz;
  const towards = (x[o] - xp[o]) * nx + (x[o + 1] - xp[o + 1]) * ny + (x[o + 2] - xp[o + 2]) * nz - carried - swung;
  if (towards < 0) {
    xp[o] += nx * towards;
    xp[o + 1] += ny * towards;
    xp[o + 2] += nz * towards;
  }
}
