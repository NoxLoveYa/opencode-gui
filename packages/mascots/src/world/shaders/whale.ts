export const WHALE = `float net(vec2 g, float t) {
  vec2 id = floor(g), f = fract(g);
  float a = 9.0, b = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 r = h22(id + o);
    vec2 q = o + 0.5 + 0.40 * sin(t * (0.6 + 0.5 * r.yx) + TAU * r) - f;
    float d = dot(q, q);
    if (d < a) { b = a; a = d; } else if (d < b) b = d;
  }
  return sqrt(b) - sqrt(a);
}
vec3 bubble(vec3 c, vec2 q, float r, float a) {
  float d = length(q);
  if (d > r * 1.3) return c;
  c = over(c, vec3(0.70, 0.93, 0.95), cut(r - d) * 0.16 * a);
  c = over(c, vec3(0.83, 0.97, 0.97), cut(r * 0.07 + px * 0.55 - abs(d - r)) * 0.9 * a);

  c = over(c, vec3(1.0), cut(min(r * 0.075 - abs(d - r * 0.68), dot(q, vec2(-0.7071, 0.7071)) - r * 0.44)) * 0.9 * a);
  return over(c, vec3(1.0), cut(r * 0.09 - length(q - r * vec2(0.42, -0.42))) * 0.8 * a);
}
vec3 bubbles(vec3 c, float D, float size, float seed, float many) {
  vec2 L = layer(D) - vec2(uHer * 0.4, 0.0);
  float cell = size * 9.0;
  float col = floor(L.x / cell);
  L.y -= uFlow * (0.05 + 0.05 * h1(col + seed)) * (1.0 + size * 8.0);
  vec2 g = vec2(L.x / cell, L.y / cell + h1(col + seed) * 7.0);
  vec2 id = floor(g), r = h22(id + seed);
  if (r.x > many + 0.2 * uBloom) return c;
  vec2 q = (fract(g) - 0.5 - (r - 0.5) * 0.5) * cell;
  q.x += size * 0.5 * sin(uT * 0.9 + r.y * 20.0);
  return bubble(c, q, size * (0.45 + 0.8 * r.y), 1.0);
}

vec3 giant(vec3 c, vec3 water) {
  float k = fract(uFlow * 0.0065 - 0.03);
  vec2 q = (layer(26.0) - vec2(mix(1.75, -1.85, k), 0.235 + 0.05 * sin(k * 9.0))) / 0.80;
  if (abs(q.x) > 0.75 || abs(q.y) > 0.35) return c;
  q.y -= 0.030 * sin(uFlow * 0.42 - q.x * 3.2) * smoothstep(-0.25, 0.6, q.x);

  float x = (q.x + 0.42) / 0.86;
  float body = -1.0, belly = 1.0;
  if (x > 0.0 && x < 1.0) {
    float s = pow(x, 0.42) * pow(1.0 - x, 0.95);
    belly = 0.255 * s * (1.0 - 0.25 * x) + 0.012;
    body = min(0.165 * s + 0.014 - q.y, q.y + belly) * 0.8;
  }

  vec2 t = turn(-0.72) * (q - vec2(0.425, 0.002));
  t.y *= t.y > 0.0 ? 1.0 : 1.45;
  float fluke = min(0.034 - abs(t.x - 0.022 - abs(t.y) * 0.62 + 1.7 * t.y * t.y) - abs(t.y) * 0.19, 0.17 - abs(t.y));
  vec2 b = q - vec2(0.235, 0.052);
  float fin = min(0.030 - b.y - max(0.0, b.x) * 0.3, min(b.y + 0.02, 0.028 - abs(b.x - b.y * 0.7)));
  vec2 w = turn(0.95) * (q - vec2(-0.13, -0.085));
  float arm = w.x > 0.0 && w.x < 0.24 ? 0.026 * (1.0 - w.x / 0.24) - abs(w.y + 1.8 * w.x * w.x) : -1.0;
  vec3 dark = mix(water, vec3(0.106, 0.290, 0.443), 0.62);
  vec3 light = mix(water, vec3(0.70, 0.90, 0.92), 0.42);
  c = over(c, dark, cut(max(max(body, fluke), fin)));
  if (body > 0.0) {

    float pale = cut(-(q.y + belly * (0.34 + 0.75 * smoothstep(0.15, 0.72, x))));
    c = over(c, light, pale);
    c = over(c, dark, pale * cut(abs(fract((q.y + 0.10 * q.x) * 62.0) - 0.5) - 0.40, 0.12) * cut(0.46 - x, 0.02) * 0.7);
    c = over(c, light, cut(0.0065 - length(q - vec2(-0.285, -0.022))));
  }
  return over(c, dark * 0.9, cut(arm));
}

vec3 school(vec3 c, vec3 water) {
  const vec2 GAP = vec2(0.085, 0.042);
  vec2 L = layer(15.0) - vec2(2.0 - fract(uFlow * 0.016 + 0.62) * 3.8, 0.10 + 0.03 * sin(uFlow * 0.2));
  if (abs(L.x) > 0.42 || abs(L.y) > 0.15) return c;
  vec2 g = L / GAP;
  g.x += 0.5 * mod(floor(g.y), 2.0);
  vec2 id = floor(g), r = h22(id + 7.0);
  if (length((id + 0.5) / vec2(4.6, 3.4)) > 1.0 - 0.1 * r.y) return c;
  vec2 f = (fract(g) - 0.5 - (r - 0.5) * 0.4) * GAP;
  f.y += 0.0025 * sin(uFlow * 3.0 + r.x * 9.0 + f.x * 90.0);
  float body = 0.0068 * (1.0 - f.x * f.x / 0.00044) - abs(f.y);
  float tail = abs(f.x - 0.025) < 0.007 ? 0.001 + (f.x - 0.018) * 0.55 - abs(f.y) : -1.0;
  c = over(c, mix(water, vec3(0.094, 0.286, 0.447), 0.7), cut(max(body, tail)));
  return over(c, vec3(0.80, 0.94, 0.94), cut(min(body - 0.001, -f.y - 0.0012)) * 0.75);
}

vec3 weed(vec3 c, float D, float x0, float foot, float tall, float fat, float seed, vec3 tone, vec3 lit) {
  vec2 q = layer(D) - vec2(x0, foot);
  float k = q.y / tall;
  if (k < 0.0 || k > 1.0 || abs(q.x) > 0.3) return c;
  float t = uFlow * 0.55 + seed;
  float x = q.x - (0.10 * sin(t + k * 2.6) + 0.05 * sin(t * 1.7 + k * 5.0)) * k * tall;

  float len = fat * 2.3 * sqrt(1.0 - k) * smoothstep(0.0, 0.16, k);
  float pitch = fat * 1.9;
  float up = q.y - abs(x) * 1.25 + (x > 0.0 ? pitch * 0.5 : 0.0);
  float along = clamp(abs(x) / len, 0.0, 1.0);
  float off = (fract(up / pitch) - 0.5) * pitch * 0.62;
  float blade = fat * 0.44 * sin(3.1416 * pow(along, 0.75)) * sqrt(1.0 - k * 0.8) - abs(off) - 2.0 * max(0.0, abs(x) - len) - 0.0008;
  c = over(c, tone, cut(max(blade, fat * 0.15 * (1.0 - k) + 0.001 - abs(x))));
  return over(c, lit, cut(min(blade - fat * 0.07, off)));
}
vec3 place() {
  vec2 S = P - uCam;

  float e = length((S - vec2(uHer * 0.6 - 0.05, 0.46)) * vec2(0.72, 1.0));
  float round_ = atan(S.x - uHer * 0.6 + 0.05, 0.46 - S.y);
  e += 0.030 * sin(round_ * 3.0 + 0.7 + uT * 0.10) + 0.018 * sin(round_ * 7.0 - uT * 0.14 + e * 5.0) + 0.007 * sin(round_ * 17.0 + uT * 0.3) - 0.03 * uVoice - 0.08 * uBloom;
  vec3 c = vec3(0.573, 0.859, 0.863);
  c = over(c, vec3(0.427, 0.773, 0.812), cut(e - 0.15, 0.004));
  c = over(c, vec3(0.310, 0.663, 0.741), cut(e - 0.29, 0.004));
  c = over(c, vec3(0.216, 0.545, 0.655), cut(e - 0.45, 0.004));
  c = over(c, vec3(0.153, 0.431, 0.565), cut(e - 0.63, 0.004));
  c = over(c, vec3(0.110, 0.333, 0.475), cut(e - 0.83, 0.004));
  vec3 water = c;

  if (S.y > 0.25) {
    float D = uView.w * 1.05 / S.y;
    float w = net(vec2((P.x - uCam.x) * D / uView.w * 0.85, D * 0.62 + uFlow * 0.06), uFlow * 0.35);
    float near = smoothstep(0.27, 0.50, S.y);
    c = over(c, mix(c, vec3(1.0), 0.35), cut(0.17 - w, 0.03) * near * 0.6);
    c = over(c, mix(c, vec3(0.93, 1.0, 0.98), 0.75), cut(0.075 + 0.05 * uVoice - w, 0.03) * near);
  }
  c = giant(c, water);

  vec2 q = S - vec2(uHer * 0.6 - 0.22, 1.35);
  float a = atan(q.x, -q.y);
  float shaft = n1(a * 9.0 + uFlow * 0.05 + 20.0) * 0.65 + n1(a * 21.0 - uFlow * 0.07) * 0.35;
  float lift = 0.085 + 0.05 * uVoice + 0.08 * uBloom;
  c = over(c, vec3(0.80, 0.97, 0.95), (cut(shaft - 0.52, 0.018) + cut(shaft - 0.66, 0.018)) * lift * smoothstep(2.1, 0.75, length(q)));
  c = school(c, water);

  for (int i = 0; i < 2; i++) {
    float n = float(i);
    vec2 L = layer(22.0 - 9.0 * n);
    float x = L.x * (1.7 + n * 0.7) + n * 4.0;
    float under = -0.035 - n * 0.085 + (0.035 + 0.012 * n) * (sin(x) + 0.5 * sin(x * 2.3 + 1.0)) - L.y;
    vec3 k = i == 0 ? vec3(0.180, 0.482, 0.596) : vec3(0.133, 0.400, 0.533);
    k = over(k, mix(k, vec3(0.60, 0.88, 0.88), 0.35), cut(0.008 + 0.006 * sin(L.x * 7.0) - under));
    c = over(c, k, cut(under));
  }
  float down = -S.y - 0.10 - 0.02 * sin(S.x * 2.2 + 0.7) - 0.02 * S.x * S.x;
  if (down > 0.0) {
    float D = uView.w * 1.25 / (down + 0.12);
    vec2 f = vec2(uCam.x + (P.x - uCam.x) * D / uView.w - uHer * 0.3, D);
    vec3 k = vec3(0.200, 0.494, 0.584);
    k = over(k, vec3(0.157, 0.416, 0.533), cut(sin(f.x * 0.9 + sin(f.y * 0.8) * 1.2) * 0.5 + sin(f.y * 1.1) * 0.4 - 0.12, 0.03));

    float rip = abs(fract(f.y * 2.6 + 0.35 * sin(f.x * 2.1) + 0.2 * sin(f.x * 5.3)) - 0.5);
    k = over(k, k * 0.88, cut(rip - 0.40, 0.05 + px * D) * smoothstep(9.0, 4.0, D));
    float w = net(f * vec2(1.25, 0.95) + 0.18 * vec2(sin(f.y * 2.0 + uFlow * 0.3), sin(f.x * 2.3 - uFlow * 0.25)), uFlow * 0.55 + 9.0);
    float soft = 0.03 + px * D * 0.8;
    float seen = smoothstep(13.0, 5.0, D);
    k = over(k, vec3(0.510, 0.808, 0.808), cut(0.125 + 0.05 * uVoice - w, soft) * 0.45 * seen);
    k = over(k, vec3(0.820, 0.965, 0.925), cut(0.052 + 0.03 * uVoice - w, soft) * 0.75 * seen);
    c = over(c, k, cut(down));
    c = over(c, vec3(0.071, 0.224, 0.357), shadow() * 0.7);
  }

  const vec3 far1 = vec3(0.125, 0.396, 0.494), far2 = vec3(0.184, 0.510, 0.573);
  const vec3 near1 = vec3(0.063, 0.224, 0.341), near2 = vec3(0.106, 0.325, 0.427);
  for (int i = 0; i < 3; i++) {
    float n = float(i);
    c = weed(c, 9.0, -0.62 - n * 0.17, -0.30, 0.62 + 0.14 * n, 0.026, n * 2.1, far1, far2);
    c = weed(c, 9.0, 0.80 + n * 0.16, -0.30, 0.44 + 0.12 * n, 0.026, 4.0 + n * 1.7, far1, far2);
  }
  c = weed(c, 4.4, -1.00, -0.78, 1.20, 0.048, 1.0, near1, near2);
  c = weed(c, 4.4, -0.80, -0.80, 0.82, 0.042, 3.0, near1, near2);
  c = weed(c, 4.4, 1.16, -0.80, 1.05, 0.048, 5.0, near1, near2);
  c = weed(c, 4.4, 1.36, -0.80, 1.30, 0.050, 6.4, near1, near2);

  c = bubbles(c, 12.0, 0.010, 3.0, 0.15);
  c = bubbles(c, 5.0, 0.020, 13.0, 0.09);
  c = bubbles(c, 3.4, 0.034, 29.0, 0.045);
  if (uGather > 0.01) for (int i = 0; i < 9; i++) {
    vec4 o = orbit(i);
    c = bubble(c, o.xy, 0.011 + 0.014 * h1(o.z + 2.0), o.w);
  }
  return c;
}
`;
