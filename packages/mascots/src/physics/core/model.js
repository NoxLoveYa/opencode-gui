import { HIT, PROJECTION, projectTriangle, segmentSegment, segmentTriangle } from './closest.js';

const REACH = 0.36;

function colliderSide(rig, collider, a, b) {
  if (collider.group === 'hands' || collider.group === 'arms') return -1;
  if (collider.group !== 'tail') return 1;
  const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2, z = (a[2] + b[2]) / 2;
  const e = rig.skirtAt(y);
  return (x / e.rx) ** 2 + ((z - e.cz) / e.rz) ** 2 < 1 ? 1 : -1;
}

const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

function rings(sheet, rest) {
  const { cols, rows, grid } = sheet;
  return Array.from({ length: rows }, (_, r) => {
    const ids = Array.from({ length: cols }, (__, c) => grid[c * rows + r] * 3);
    const x = ids.reduce((sum, k) => sum + rest[k], 0) / cols;
    const z = ids.reduce((sum, k) => sum + rest[k + 2], 0) / cols;
    const angle = Float64Array.from(ids, (k) => Math.atan2(rest[k] - x, rest[k + 2] - z));
    const rho = Float64Array.from(ids, (k) => Math.hypot(rest[k] - x, rest[k + 2] - z));
    const step = Float64Array.from(angle, (a, c) => wrap(angle[(c + 1) % cols] - a));
    return { x, z, radius: Math.max(...rho), angle, rho, step };
  });
}

function patches(sheet, under, base, rest, pinned) {
  const points = [...sheet.grid].filter((i) => !pinned[i]);
  const indices = new Int32Array(points.length * 3);
  const weights = new Float64Array(points.length * 3);
  const rows = new Int32Array(points.length * 3);
  const height = new Float64Array(points.length);
  const row = new Map([...under.grid].map((i, n) => [i, n % under.rows]));
  points.forEach((i, n) => {
    const p = [rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]];
    let best = Infinity;
    for (let t = 0; t < under.tris.length; t += 3) {
      const tri = [under.tris[t], under.tris[t + 1], under.tris[t + 2]];
      segmentTriangle(...p, ...p, ...tri.flatMap((j) => [rest[j * 3], rest[j * 3 + 1], rest[j * 3 + 2]]), 1, 1);
      if (HIT[4] >= best) continue;
      best = HIT[4];
      indices.set(tri, n * 3);
      weights.set(HIT.subarray(0, 3), n * 3);
    }
    let bx = 0, bz = 0, cx = 0, cz = 0;
    for (let j = 0; j < 3; j++) {
      const k = indices[n * 3 + j] * 3;
      const w = weights[n * 3 + j];
      const r = row.get(indices[n * 3 + j]);
      rows[n * 3 + j] = r;
      bx += rest[k] * w;
      bz += rest[k + 2] * w;
      cx += under.ring[r].x * w;
      cz += under.ring[r].z * w;
    }
    const nx = bx - cx, nz = bz - cz;
    height[n] = ((p[0] - bx) * nx + (p[2] - bz) * nz) / (Math.hypot(nx, nz) || 1);
  });
  return { base, points: Int32Array.from(points), indices, weights, rings: rows, height };
}

function abreast(rig, chains, chainStart, chainAnchor) {
  return rig.abreast.flatMap(([a, b, most]) => {
    const [ca, cb] = [a, b].map((name) => chains.findIndex((c) => c.name === name));
    if (ca < 0 || cb < 0) throw new Error(`abreast: unknown chains ${a}, ${b}`);
    return chains[ca].points.slice(1, chains[cb].points.length).map((p, n) => {
      const ahead = chains[cb].points[n + 1][2] - p[2];
      return { i: chainStart[ca] + n + 1, j: chainStart[cb] + n + 1, anchor: chainAnchor[ca], ahead, most };
    });
  });
}

export function buildModel(rig, solids = null) {
  const chains = rig.chains;
  const groups = [...new Set(chains.map((c) => c.group))];
  const count = chains.reduce((n, c) => n + c.points.length, 0);
  const rest = new Float64Array(count * 3);
  const chainStart = new Int32Array(chains.length);
  const chainCount = new Int32Array(chains.length);
  const group = new Int32Array(count);
  const chain = new Int32Array(count);
  const rootArc = new Float64Array(count);
  const length = new Float64Array(count);
  const pinned = new Uint8Array(count);

  const chainBone = new Map();
  let n = 0;
  chains.forEach((c, ci) => {
    chainStart[ci] = n;
    chainCount[ci] = c.points.length;
    c.bones.forEach((name, i) => chainBone.set(name, [ci, i]));
    c.points.forEach((p, i) => {
      rest.set(p, n * 3);
      group[n] = groups.indexOf(c.group);
      chain[n] = ci;
      if (i === 0) pinned[n] = 1;
      else {
        const q = c.points[i - 1];
        length[n] = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        rootArc[n] = rootArc[n - 1] + length[n];
      }
      n++;
    });
  });

  const anchorNames = [];
  const anchor = (name) => {
    const i = anchorNames.indexOf(name);
    return i >= 0 ? i : anchorNames.push(name) - 1;
  };
  const hipsAnchor = anchor('hips');

  const chainAnchor = new Int32Array(chains.length);
  const chainParentChain = new Int32Array(chains.length).fill(-1);
  const chainParentBone = new Int32Array(chains.length).fill(-1);
  chains.forEach((c, ci) => {
    const on = chainBone.get(c.parent);
    if (!on) chainAnchor[ci] = anchor(c.parent);
    else {
      [chainParentChain[ci], chainParentBone[ci]] = on;
      chainAnchor[ci] = chainAnchor[on[0]];
    }
  });

  chains.forEach((c) => {
    if (rig.spec.physics[c.group].raise) anchor(c.parent.replace('Shoulder', 'UpperArm'));
    if (c.carry) anchor(c.carry.bone);
  });

  solids?.bones.forEach((b) => [b.bone, ...(b.on ?? [])].forEach(anchor));

  const colliders = rig.colliders.map((c) => {
    const on = chainBone.get(c.bone);
    const boneRest = rig.position(c.bone);
    const a = c.a.map((v, k) => v + boneRest[k]);
    const b = c.b.map((v, k) => v + boneRest[k]);
    const p0 = on ? chainStart[on[0]] + on[1] : -1;
    return {
      name: c.name,
      group: c.group,
      anchor: on ? -1 : anchor(c.bone),
      localA: c.a,
      localB: c.b,
      p0,
      p1: on ? p0 + 1 : -1,
      r: c.r,
      restA: a,
      restB: b,
      side: colliderSide(rig, c, a, b),
    };
  });

  const virtual = [];
  const goalAnchor = Int32Array.from(chainAnchor);
  chains.forEach((c, ci) => {
    const pc = chainParentChain[ci];
    if (pc < 0) return;
    const particle = chainStart[pc] + chainParentBone[ci];
    goalAnchor[ci] = anchorNames.length + virtual.length;
    virtual.push({ particle, root: chainStart[pc], base: chainAnchor[ci], restBone: rig.position(c.parent) });
  });
  const home = Int32Array.from(chain, (ci) => goalAnchor[ci]);
  const carried = [];
  chains.forEach((c, ci) => {
    if (!c.carry) return;
    if (chainParentChain[ci] >= 0) throw new Error(`${c.name}: a chain on a chain cannot be carried as well`);
    const base = chainAnchor[ci];
    const carry = anchorNames.indexOf(c.carry.bone);
    const rest = rig.position(c.carry.bone);
    const offset = rest.map((v, k) => v - rig.position(anchorNames[base])[k]);
    c.points.forEach((_, i) => {
      const weight = c.carry.weights[i];
      if (!(weight > 0)) return;
      let n = carried.findIndex((e) => e.base === base && e.carry === carry && e.weight === weight);
      if (n < 0) n = carried.push({ base, carry, weight, offset, rest }) - 1;
      home[chainStart[ci] + i] = anchorNames.length + virtual.length + n;
    });
  });
  const anchorCount = anchorNames.length + virtual.length + carried.length;
  const anchorRest = new Float64Array(anchorCount * 3);
  anchorNames.forEach((name, i) => anchorRest.set(rig.position(name), i * 3));
  virtual.forEach((v, i) => anchorRest.set(v.restBone, (anchorNames.length + i) * 3));
  carried.forEach((v, i) => anchorRest.set(v.rest, (anchorNames.length + virtual.length + i) * 3));

  const floorY = rig.floor.y;
  const sheetOf = (c) => (c.sheet ? (c.sheet.name ?? c.group) : null);
  const sheets = [...new Set(chains.map(sheetOf).filter(Boolean))].map((name) => {
      const columns = chains
        .map((c, ci) => ({ c, ci }))
        .filter(({ c }) => sheetOf(c) === name)
        .sort((a, b) => a.c.sheet.column - b.c.sheet.column);
      const cols = columns.length;
      const rows = columns[0].c.points.length;
      const closed = columns[0].c.sheet.closed;
      const grid = new Int32Array(cols * rows);
      columns.forEach(({ ci }, c) => {
        for (let r = 0; r < rows; r++) grid[c * rows + r] = chainStart[ci] + r;
      });
      const at = (c, r) => grid[(((c % cols) + cols) % cols) * rows + r];
      const spans = closed ? cols : cols - 1;

      const tris = [];
      for (let c = 0; c < spans; c++) {
        for (let r = 0; r < rows - 1; r++) {
          tris.push(at(c, r), at(c, r + 1), at(c + 1, r));
          tris.push(at(c + 1, r), at(c, r + 1), at(c + 1, r + 1));
        }
      }
      let outward = 0;
      for (let t = 0; t < tris.length; t += 3) {
        const [a, b, d] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
        const e1 = [0, 1, 2].map((k) => rest[b + k] - rest[a + k]);
        const e2 = [0, 1, 2].map((k) => rest[d + k] - rest[a + k]);
        const nx = e1[1] * e2[2] - e1[2] * e2[1];
        const nz = e1[0] * e2[1] - e1[1] * e2[0];
        const cx = (rest[a] + rest[b] + rest[d]) / 3;
        const cz = (rest[a + 2] + rest[b + 2] + rest[d + 2]) / 3 - rig.skirtAt(rest[a + 1]).cz;
        outward += nx * cx + nz * cz;
      }
      const sign = Math.sign(outward);

      const edges = [];
      const edge = (i, j, kind) => {
        const d = Math.hypot(rest[i * 3] - rest[j * 3], rest[i * 3 + 1] - rest[j * 3 + 1], rest[i * 3 + 2] - rest[j * 3 + 2]);
        edges.push([i, j, d, kind]);
      };
      for (let r = 1; r < rows; r++) {
        for (let c = 0; c < spans; c++) edge(at(c, r), at(c + 1, r), 0);
      }
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < spans; c++) {
          edge(at(c, r), at(c + 1, r + 1), 1);
          edge(at(c + 1, r), at(c, r + 1), 1);
        }
      }
      for (let r = 1; r < rows; r++) {
        for (let c = 0; c < (closed ? cols : cols - 2); c++) edge(at(c, r), at(c + 2, r), 2);
      }
      const g = columns[0].c.group;
      return {
        name,
        group: g,
        groupId: groups.indexOf(g),
        cols,
        rows,
        closed,
        grid,
        chainIds: columns.map(({ ci }) => ci),
        tris: Int32Array.from(tris),
        sign,
        edgeI: Int32Array.from(edges, (e) => e[0]),
        edgeJ: Int32Array.from(edges, (e) => e[1]),
        edgeRest: Float64Array.from(edges, (e) => e[2]),
        edgeKind: Uint8Array.from(edges, (e) => e[3]),
        under:  ([]),
        colliders: new Int32Array(0),
        sides: new Float64Array(0),
        restDist: new Float64Array(0),
        anchor: 0,
        ring:  (null),
        over:  (null),
      };
    });

  for (const sheet of sheets) sheet.anchor = chainAnchor[sheet.chainIds[0]];
  for (const v of virtual) {
    v.sheet = sheets.find((s) => s.chainIds.includes(chain[v.root])) ?? null;
    v.column = v.sheet ? v.sheet.chainIds.indexOf(chain[v.root]) : -1;
  }
  for (const sheet of sheets) if (sheet.closed) sheet.ring = rings(sheet, rest);

  const layers = groups.map((g) => {
    const row = rig.layers[g] ?? { colliders: [], chains: [] };
    return {
      colliders: Int32Array.from(colliders.map((c, k) => (row.colliders.includes(c.group) ? k : -1)).filter((k) => k >= 0)),
      floor: row.colliders.includes(rig.floor.group),
      chains: row.chains,
    };
  });

  for (const sheet of sheets) sheet.under = sheets.filter((s) => s !== sheet && layers[sheet.groupId].chains.includes(s.group)).map((s) => s.group);

  for (const sheet of sheets) {
    const base = sheets.findIndex((s) => s.closed && sheet.under.includes(s.group));
    if (base >= 0 && !sheet.closed) sheet.over = patches(sheet, sheets[base], base, rest, pinned);
  }

  const restTriangle = (k, a, b, d) => {
    const c = colliders[k];
    const e1 = [0, 1, 2].map((i) => rest[b * 3 + i] - rest[a * 3 + i]);
    const e2 = [0, 1, 2].map((i) => rest[d * 3 + i] - rest[a * 3 + i]);
    const nv = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const len = Math.hypot(...nv) || 1;
    const height = (p) => (nv[0] * (p[0] - rest[a * 3]) + nv[1] * (p[1] - rest[a * 3 + 1]) + nv[2] * (p[2] - rest[a * 3 + 2])) / len;
    segmentTriangle(
      ...c.restA, ...c.restB,
      rest[a * 3], rest[a * 3 + 1], rest[a * 3 + 2],
      rest[b * 3], rest[b * 3 + 1], rest[b * 3 + 2],
      rest[d * 3], rest[d * 3 + 1], rest[d * 3 + 2],
      height(c.restA), height(c.restB),
    );
    const dist = Math.sqrt(HIT[4]);
    return dist < 0.004 ? -1 : dist;
  };
  for (const sheet of sheets) {
    sheet.colliders = layers[sheet.groupId].colliders;
    const row = rig.layers[sheet.group] ?? {};
    sheet.sides = Float64Array.from(sheet.colliders, (k) => {
      const c = colliders[k];
      return row.inside?.includes(c.group) ? 1 : row.outside?.includes(c.group) ? -1 : c.side;
    });
    const tris = sheet.tris.length / 3;
    sheet.restDist = new Float64Array(sheet.colliders.length * tris);
    sheet.colliders.forEach((k, slot) => {
      for (let t = 0; t < tris; t++) {
        sheet.restDist[slot * tris + t] = restTriangle(k, sheet.tris[t * 3], sheet.tris[t * 3 + 1], sheet.tris[t * 3 + 2]);
      }
    });
  }

  const segments = [];
  chains.forEach((c, ci) => {
    if (c.sheet) return;
    for (let i = 1; i < c.points.length; i++) segments.push([chainStart[ci] + i - 1, chainStart[ci] + i]);
  });
  const segA = Int32Array.from(segments, (s) => s[0]);
  const segB = Int32Array.from(segments, (s) => s[1]);
  const point = (i) => [rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]];
  const segDistance = (a, b, p, q) => Math.sqrt(segmentSegment(...point(a), ...point(b), ...p, ...q));

  const bodyPairs = [];
  const bodyRest = [];
  segments.forEach(([a, b], s) => {
    for (const k of layers[group[b]].colliders) {
      const c = colliders[k];
      if (c.p0 >= 0 && chain[c.p0] === chain[b]) continue;
      bodyPairs.push(s, k);
      bodyRest.push(segDistance(a, b, c.restA, c.restB));
    }
  });

  const strandPairs = [];
  const strandRest = [];
  const allows = (g, h) => layers[g].chains.includes(groups[h]);
  for (let s = 0; s < segments.length; s++) {
    for (let u = s + 1; u < segments.length; u++) {
      const [a, b] = segments[s];
      const [c, d] = segments[u];
      if (chain[a] === chain[c]) continue;
      if (groups[group[a]] === 'tail' || groups[group[c]] === 'tail') continue;
      if (!allows(group[a], group[c]) && !allows(group[c], group[a])) continue;
      const dist = segDistance(a, b, point(c), point(d));
      if (dist < 0.004 || dist > REACH) continue;
      strandPairs.push(s, u);
      strandRest.push(dist);
    }
  }

  const samples = [];
  const addSample = (sheetId, side, indices, weights, around = false, moves = [1, 1]) => {
    const sheet = sheets[sheetId];
    const p = [0, 1, 2].map((k) => indices.reduce((sum, i, j) => sum + rest[i * 3 + k] * weights[j], 0));
    const candidates = [];
    let signed = Infinity;
    for (let t = 0; t < sheet.tris.length; t += 3) {
      const [a, b, c] = [sheet.tris[t], sheet.tris[t + 1], sheet.tris[t + 2]];
      segmentTriangle(...p, ...p, ...point(a), ...point(b), ...point(c), 1, 1);
      const height = (rest[a * 3 + 1] + rest[b * 3 + 1] + rest[c * 3 + 1]) / 3;
      if (around ? Math.abs(height - p[1]) > 0.3 : Math.sqrt(HIT[4]) > REACH) continue;
      candidates.push(t / 3);
      if (!projectTriangle(rest, a * 3, b * 3, c * 3, p[0], p[1], p[2], sheet.sign)) continue;
      if (Math.abs(PROJECTION[0]) < Math.abs(signed)) signed = PROJECTION[0];
    }
    if (!candidates.length) return;
    const allowed = Number.isFinite(signed) ? signed * side : Infinity;
    if (allowed < -0.01) return;
    samples.push({ sheet: sheetId, side, indices, weights, allowed, around, point: moves[0], tri: moves[1], candidates: Int32Array.from(candidates) });
  };

  sheets.forEach((sheet, sheetId) => {
    chains.forEach((c, ci) => {
      if (!allows(groups.indexOf(c.group), sheet.groupId) || c.group === sheet.group) return;
      if (rig.layers[sheet.group].colliders.includes(c.group)) return;
      const moves = [1, rig.layers[c.group].yields ? 0 : 1];
      for (let i = 1; i < c.points.length; i++) {
        const p = chainStart[ci] + i;
        addSample(sheetId, 1, [p], [1], true, moves);
        if (!pinned[p - 1]) addSample(sheetId, 1, [p - 1, p], [0.5, 0.5], true, moves);
      }
    });
    sheets.forEach((over, overId) => {
      if (overId === sheetId || !allows(over.groupId, sheet.groupId)) return;
      const inside = (from, to, side, moves) => {
        const done = new Set();
        const add = (indices) => {
          const free = indices.filter((i) => !pinned[i]);
          const key = [...indices].sort((a, b) => a - b).join();
          if (!free.length || done.has(key)) return;
          done.add(key);
          addSample(to, side, indices, indices.map(() => 1 / indices.length), false, moves);
        };
        for (let t = 0; t < from.tris.length; t += 3) {
          const [a, b, c] = [from.tris[t], from.tris[t + 1], from.tris[t + 2]];
          [[a], [b], [c], [a, b], [b, c], [c, a], [a, b, c]].forEach(add);
        }
      };
      const yields = rig.layers[over.group].yields;
      inside(over, sheetId, 1, yields ? [1, 0] : [1, 1]);
      inside(sheet, overId, -1, yields ? [0, 1] : [1, 1]);
    });
  });

  const outward = new Float64Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = rest[i * 3];
    const z = rest[i * 3 + 2] - rig.skirtAt(rest[i * 3 + 1]).cz;
    const l = Math.hypot(x, z) || 1;
    outward.set([x / l, z / l], i * 2);
  }
  const raise = chains.map((c) => {
    if (!rig.spec.physics[c.group].raise) return null;
    const arm = c.parent.replace('Shoulder', 'UpperArm');
    return { anchor: anchorNames.indexOf(arm), side: Math.sign(c.points[0][0]) };
  });

  const floorRest = new Float64Array(count);
  for (let i = 0; i < count; i++) floorRest[i] = Math.max(0, rest[i * 3 + 1] - floorY);

  return {
    rig,
    groups,
    count,
    rest,
    chains,
    chainStart,
    chainCount,
    group,
    chain,
    rootArc,
    length,
    pinned,
    anchorNames,
    anchorRest,
    anchorCount,
    hipsAnchor,
    cols: Math.max(0, ...sheets.map((s) => s.cols)),
    virtual,
    carried,
    home,
    chainAnchor,
    goalAnchor,
    chainParentChain,
    chainParentBone,
    colliders,
    sheets,
    layers,
    segA,
    segB,
    bodyPairs: Int32Array.from(bodyPairs),
    bodyRest: Float64Array.from(bodyRest),
    strandPairs: Int32Array.from(strandPairs),
    abreast: abreast(rig, chains, chainStart, chainAnchor),
    strandRest: Float64Array.from(strandRest),
    samples,
    floorY,
    floorRest,
    outward,
    raise,
  };
}
