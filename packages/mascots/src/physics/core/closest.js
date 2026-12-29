export const PAIR = new Float64Array(2);
export const HIT = new Float64Array(5);
const BARY = new Float64Array(3);

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function segmentSegment(p1x, p1y, p1z, q1x, q1y, q1z, p2x, p2y, p2z, q2x, q2y, q2z) {
  const d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z;
  const d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z;
  const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0;
  let t = 0;
  if (a > 1e-12) {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e > 1e-12) {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      if (denom > 1e-12) s = clamp01((b * f - c * e) / denom);
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    } else s = clamp01(-c / a);
  } else if (e > 1e-12) t = clamp01(f / e);
  PAIR[0] = s;
  PAIR[1] = t;
  const x = rx + d1x * s - d2x * t;
  const y = ry + d1y * s - d2y * t;
  const z = rz + d1z * s - d2z * t;
  return x * x + y * y + z * z;
}

function pointTriangle(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  let u, v, w;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  const va = d3 * d6 - d5 * d4;
  const vb = d5 * d2 - d1 * d6;
  const vc = d1 * d4 - d3 * d2;
  if (d1 <= 0 && d2 <= 0) {
    u = 1;
    v = 0;
    w = 0;
  } else if (d3 >= 0 && d4 <= d3) {
    u = 0;
    v = 1;
    w = 0;
  } else if (d6 >= 0 && d5 <= d6) {
    u = 0;
    v = 0;
    w = 1;
  } else if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    v = d1 / (d1 - d3);
    u = 1 - v;
    w = 0;
  } else if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    w = d2 / (d2 - d6);
    u = 1 - w;
    v = 0;
  } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    v = 1 - w;
    u = 0;
  } else {
    const denom = 1 / (va + vb + vc);
    v = vb * denom;
    w = vc * denom;
    u = 1 - v - w;
  }
  BARY[0] = u;
  BARY[1] = v;
  BARY[2] = w;
  const x = ax * u + bx * v + cx * w - px;
  const y = ay * u + by * v + cy * w - py;
  const z = az * u + bz * v + cz * w - pz;
  return x * x + y * y + z * z;
}

export const PROJECTION = new Float64Array(7);

export function projectTriangle(pos, a, b, c, px, py, pz, face, margin = 0.03) {
  const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2];
  const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
  const vx = px - pos[a], vy = py - pos[a + 1], vz = pz - pos[a + 2];
  const d11 = e1x * e1x + e1y * e1y + e1z * e1z;
  const d12 = e1x * e2x + e1y * e2y + e1z * e2z;
  const d22 = e2x * e2x + e2y * e2y + e2z * e2z;
  const q1 = vx * e1x + vy * e1y + vz * e1z;
  const q2 = vx * e2x + vy * e2y + vz * e2z;
  const inverse = d11 * d22 - d12 * d12;
  if (inverse < 1e-14) return false;
  const v = (d22 * q1 - d12 * q2) / inverse;
  const w = (d11 * q2 - d12 * q1) / inverse;
  const u = 1 - v - w;
  if (u < -margin || v < -margin || w < -margin) return false;
  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const scale = face / Math.sqrt(nx * nx + ny * ny + nz * nz);
  nx *= scale;
  ny *= scale;
  nz *= scale;
  PROJECTION[0] = vx * nx + vy * ny + vz * nz;
  PROJECTION[1] = u;
  PROJECTION[2] = v;
  PROJECTION[3] = w;
  PROJECTION[4] = nx;
  PROJECTION[5] = ny;
  PROJECTION[6] = nz;
  return true;
}

function keep(d, t, u, v, w) {
  if (d >= HIT[4]) return;
  HIT[0] = u;
  HIT[1] = v;
  HIT[2] = w;
  HIT[3] = t;
  HIT[4] = d;
}

export function segmentTriangle(px, py, pz, qx, qy, qz, ax, ay, az, bx, by, bz, cx, cy, cz, hp, hq) {
  HIT[4] = Infinity;
  if (hp * hq < 0) {
    const t = hp / (hp - hq);
    const x = px + (qx - px) * t, y = py + (qy - py) * t, z = pz + (qz - pz) * t;
    const d = pointTriangle(x, y, z, ax, ay, az, bx, by, bz, cx, cy, cz);
    if (d < 1e-12) {
      keep(0, t, BARY[0], BARY[1], BARY[2]);
      return;
    }
  }
  keep(pointTriangle(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz), 0, BARY[0], BARY[1], BARY[2]);
  keep(pointTriangle(qx, qy, qz, ax, ay, az, bx, by, bz, cx, cy, cz), 1, BARY[0], BARY[1], BARY[2]);
  let d = segmentSegment(px, py, pz, qx, qy, qz, ax, ay, az, bx, by, bz);
  keep(d, PAIR[0], 1 - PAIR[1], PAIR[1], 0);
  d = segmentSegment(px, py, pz, qx, qy, qz, bx, by, bz, cx, cy, cz);
  keep(d, PAIR[0], 0, 1 - PAIR[1], PAIR[1]);
  d = segmentSegment(px, py, pz, qx, qy, qz, cx, cy, cz, ax, ay, az);
  keep(d, PAIR[0], PAIR[1], 0, 1 - PAIR[1]);
}
