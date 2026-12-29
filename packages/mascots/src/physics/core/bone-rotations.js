import { quatBetween, quatDivide, quatMultiply, rotate } from './math.js';

const V = new Float64Array(3);
const L = new Float64Array(4);
const F = new Float64Array(4);
const inverse = new Float64Array(4);
const UNIT = new Float64Array([0, 0, 0, 1]);

const MAX_ROLL = 1.4;

export function roll(local, o, ax, ay, az, rx, ry, rz, lx, ly, lz) {
  const a = 1 / Math.max(1e-9, Math.sqrt(ax * ax + ay * ay + az * az));
  ax *= a;
  ay *= a;
  az *= a;
  const full = Math.sqrt(rx * rx + ry * ry + rz * rz);
  rotate(V, 0, local, o, rx, ry, rz);
  const s = V[0] * ax + V[1] * ay + V[2] * az;
  const sx = V[0] - ax * s, sy = V[1] - ay * s, sz = V[2] - az * s;
  const t = lx * ax + ly * ay + lz * az;
  lx -= ax * t;
  ly -= ay * t;
  lz -= az * t;
  const sin = ax * (sy * lz - sz * ly) + ay * (sz * lx - sx * lz) + az * (sx * ly - sy * lx);
  let angle = Math.atan2(sin, sx * lx + sy * ly + sz * lz);
  angle = Math.max(-MAX_ROLL, Math.min(MAX_ROLL, angle));
  angle *= Math.min(1, Math.sqrt(lx * lx + ly * ly + lz * lz) / Math.max(1e-9, full * 0.5));
  const h = Math.sin(angle / 2);
  F[0] = ax * h;
  F[1] = ay * h;
  F[2] = az * h;
  F[3] = Math.cos(angle / 2);
  quatMultiply(L, 0, F, 0, local, o);
  local.set(L, o);
}

export function across(sheet, positions, c, r, out) {
  const { cols, rows, closed, grid } = sheet;
  const left = closed ? (c + cols - 1) % cols : Math.max(0, c - 1);
  const right = closed ? (c + 1) % cols : Math.min(cols - 1, c + 1);
  for (let d = 0; d < 3; d++) {
    out[d] =
      positions[grid[right * rows + r] * 3 + d] -
      positions[grid[left * rows + r] * 3 + d] +
      positions[grid[right * rows + r + 1] * 3 + d] -
      positions[grid[left * rows + r + 1] * 3 + d];
  }
}

export function createBoneWriter(model) {
  const bones = [];
  const first = new Int32Array(model.chains.length);
  model.chains.forEach((chain, c) => {
    first[c] = bones.length;
    const sheet = model.sheets.find((s) => s.chainIds.includes(c));
    chain.bones.forEach((name, i) => {
      const particle = model.chainStart[c] + i;
      const column = sheet ? sheet.chainIds.indexOf(c) : -1;
      const aims = i + 1 < chain.points.length;
      const restAcross = [0, 0, 0];
      if (sheet && aims) across(sheet, model.rest, column, i, restAcross);
      const parentRest = i ? model.rest.subarray((particle - 1) * 3, particle * 3) : Float64Array.from(model.rig.position(chain.parent));
      const offset = [0, 1, 2].map((d) => model.rest[particle * 3 + d] - parentRest[d]);
      bones.push({ name, particle, chain: c, index: i, sheet, column, aims, restAcross, offset });
    });
  });

  const parentBone = model.chains.map((chain, c) =>
    model.chainParentChain[c] < 0 ? -1 : first[model.chainParentChain[c]] + model.chainParentBone[c],
  );
  const local = new Float64Array(bones.length * 4);
  const world = new Float64Array(bones.length * 4);
  const position = new Float64Array(bones.length * 3);

  return {
    names: bones.map((b) => b.name),
    local,
    write(state) {
      const { out, now } = state;
      for (let n = 0; n < bones.length; n++) {
        const bone = bones[n];
        const c = bone.chain;
        const hung = bone.index === 0 && parentBone[c] < 0;
        const p = bone.index ? n - 1 : parentBone[c];
        const quats = hung ? now.quat : world;
        const q = hung ? model.chainAnchor[c] * 4 : p * 4;
        const base = hung ? now.pos : position;
        const b = hung ? model.chainAnchor[c] * 3 : p * 3;
        rotate(V, 0, quats, q, bone.offset[0], bone.offset[1], bone.offset[2]);
        const px = base[b] + V[0], py = base[b + 1] + V[1], pz = base[b + 2] + V[2];
        position[n * 3] = px;
        position[n * 3 + 1] = py;
        position[n * 3 + 2] = pz;

        const k = bone.particle * 3;
        if (!bone.aims) {
          local.set(UNIT, n * 4);
        } else {
          quatDivide(inverse, 0, quats, q, UNIT, 0);
          rotate(V, 0, inverse, 0, out[k + 3] - px, out[k + 4] - py, out[k + 5] - pz);
          const ax = V[0], ay = V[1], az = V[2];
          const r = model.rest;
          quatBetween(local, n * 4, r[k + 3] - r[k], r[k + 4] - r[k + 1], r[k + 5] - r[k + 2], ax, ay, az);
          if (bone.sheet) {
            across(bone.sheet, out, bone.column, bone.index, V);
            rotate(V, 0, inverse, 0, V[0], V[1], V[2]);
            const [rx, ry, rz] = bone.restAcross;
            roll(local, n * 4, ax, ay, az, rx, ry, rz, V[0], V[1], V[2]);
          }
        }
        quatMultiply(world, n * 4, quats, q, local, n * 4);
      }
    },
  };
}
