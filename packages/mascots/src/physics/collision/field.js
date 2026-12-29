export const CELL = 0.006;
export const BAND = 0.018;

export const SAMPLE = new Float64Array(4);

export function sample(field, x, y, z, within) {
  const [nx, ny, nz] = field.size;
  const { origin, value } = field;
  const gx = (x - origin[0]) / CELL, gy = (y - origin[1]) / CELL, gz = (z - origin[2]) / CELL;
  if (!(gx >= 0 && gy >= 0 && gz >= 0 && gx < nx - 1 && gy < ny - 1 && gz < nz - 1)) return false;
  const i = gx | 0, j = gy | 0, k = gz | 0;
  const u = gx - i, v = gy - j, w = gz - k;
  const n = i + nx * (j + ny * k);
  const a = value[n], b = value[n + 1], c = value[n + nx], d = value[n + nx + 1];
  const m = n + nx * ny;
  const e = value[m], f = value[m + 1], g = value[m + nx], h = value[m + nx + 1];
  const x00 = a + (b - a) * u, x10 = c + (d - c) * u, x01 = e + (f - e) * u, x11 = g + (h - g) * u;
  const y0 = x00 + (x10 - x00) * v, y1 = x01 + (x11 - x01) * v;
  const dist = (y0 + (y1 - y0) * w) * field.step;
  if (dist >= within) return false;
  const dx = ((b - a) * (1 - v) + (d - c) * v) * (1 - w) + ((f - e) * (1 - v) + (h - g) * v) * w;
  const dy = (x10 - x00) * (1 - w) + (x11 - x01) * w;
  const dz = y1 - y0;
  const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
  SAMPLE[0] = dist;
  if (l > 1e-9) {
    SAMPLE[1] = dx / l;
    SAMPLE[2] = dy / l;
    SAMPLE[3] = dz / l;
  } else SAMPLE[1] = SAMPLE[2] = SAMPLE[3] = 0;
  return true;
}
