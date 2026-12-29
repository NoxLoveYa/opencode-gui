export const ASTRA = `vec3 aurora(vec3 c, float n, vec3 low, vec3 high) {
  vec2 L = layer(80.0);
  float t = uFlow * (0.09 - 0.02 * n) + n * 4.0;
  float x = L.x * (1.0 - 0.25 * uGather);
  float hem = 0.085 + n * 0.125 + (0.055 + 0.02 * n) * sin(x * 2.3 + t) + 0.03 * sin(x * 5.1 - t * 1.7 + n) + 0.05 * x * (n - 1.0);

  float fold = x * 7.0 + 1.5 * sin(x * 3.1 + t * 1.3) + n * 9.0;
  float pleat = 0.5 + 0.5 * sin(fold * 2.0) * cos(fold * 0.73 + t);
  float up = L.y - hem - 0.012 * sin(fold * 2.0);
  if (up < -px) return c;
  float h = up / ((0.24 + 0.14 * pleat) * (1.0 + 0.22 * uVoice + 0.4 * uBloom) * (0.8 + 0.4 * n1(x * 1.3 + t * 0.5)));

  float lean = x + up * 0.10;
  float thread = 0.62 * n1(lean * 34.0 + n * 31.0 + t) + 0.38 * n1(lean * 13.0 - t);
  float four = thread * 5.0;
  thread = (floor(four) + cut(fract(four) - 0.5, 0.18)) / 5.0;
  float light = max(0.0, 1.0 - h * (1.45 - 0.9 * thread));
  float on = cut(up);
  c = over(c, mix(high, low, light), light * (0.40 + 0.60 * thread) * (0.72 - 0.10 * n) * on);

  return over(c, mix(low, vec3(1.0), 0.45), on * cut(0.003 + 0.007 * pleat - up) * (0.18 + 0.62 * pleat));
}
vec3 stars(vec3 c, float size, float seed, float many) {
  vec2 g = turn(uT * 0.0025) * (P - uCam) / size + seed;
  vec2 id = floor(g), r = h22(id);
  if (r.x > many) return c;
  vec2 q = (fract(g) - 0.5 - (r.yx - 0.5) * 0.6) * size;
  float tw = 0.5 + 0.5 * sin(uT * (0.5 + r.y * 1.1) + r.y * 60.0);
  float s = size * (0.10 + 0.12 * h2(id + 5.0)) * (0.55 + 0.45 * tw + 0.5 * uBloom);
  return over(c, vec3(0.949, 0.918, 1.0), starcut(q, s) * (0.55 + 0.45 * tw));
}

vec3 crystals(vec3 c, float D, float wide, float tall, vec3 lit, vec3 mid, vec3 dark, float seed) {
  vec2 L = layer(D) - vec2(uHer * 0.3, 0.0);
  float y = L.y + 1.25 * uView.w / D;
  if (y > tall * 1.35 || y < -wide) return c;
  float g = floor(L.x / wide);
  for (int j = -1; j <= 1; j++) {
    float id = g + float(j);
    float a = h1(id + seed), b = h1(id * 1.7 + seed + 9.0);

    float bowl = smoothstep(0.2, 1.1, abs((id + 0.5) * wide));
    float high = tall * (0.35 + 0.65 * a) * (0.35 + 0.95 * bowl);
    float x = L.x - (id + 0.5 + 0.5 * (b - 0.5)) * wide - (b - 0.5) * 0.35 * y;
    float girth = wide * (0.30 + 0.28 * b);

    if (high < girth * 3.0) continue;
    float shoulder = high * 0.66;
    float w = y < shoulder ? girth * (0.80 + 0.20 * max(y, 0.0) / shoulder) : girth * (1.0 - (y - shoulder) / (high - shoulder));
    float inside = min(w - abs(x), y + (0.35 + 0.4 * a) * girth - abs(x + girth * (b - 0.5)) * 0.5);
    if (inside < -px) continue;
    float ridge = girth * (0.18 - 0.55 * a) * clamp((high - y) / (high - shoulder), 0.0, 1.0);
    vec3 k = over(lit, dark, cut(x - ridge));

    k = over(k, mid * (1.0 - 0.17 * cut(x - ridge)), cut(shoulder * (0.45 + 0.3 * b) - y + abs(x) * 1.3));
    k = over(k, mix(lit, vec3(1.0), 0.35), cut(0.0018 + px * 0.4 - abs(x - ridge)) * cut(y - shoulder * 0.4) * 0.8);
    c = over(c, k, cut(inside));
  }
  return c;
}
float segment(vec2 q, vec2 a, vec2 b, float k) {
  vec2 d = b - a;
  return length(q - a - d * clamp(dot(q - a, d) / dot(d, d), 0.0, clamp(k, 0.0, 1.0)));
}
vec3 constellation(vec3 c) {
  vec2 q = layer(30.0) - vec2(uHer, 0.0) - THOUGHT;
  vec2 a = vec2(-0.21, 0.05), b = vec2(-0.09, 0.125), d = vec2(0.02, 0.05), f = vec2(0.13, 0.10), g = vec2(0.075, -0.065), h = vec2(-0.075, -0.05);
  float k = uGather * 6.0;
  float l = segment(q, a, b, k);
  if (k > 1.0) l = min(l, segment(q, b, d, k - 1.0));
  if (k > 2.0) l = min(l, segment(q, d, f, k - 2.0));
  if (k > 3.0) l = min(l, segment(q, d, g, k - 3.0));
  if (k > 4.0) l = min(l, segment(q, g, h, k - 4.0));
  if (k > 5.0) l = min(l, segment(q, h, d, k - 5.0));
  c = over(c, vec3(0.86, 0.80, 1.0), cut(0.0013 + px * 0.3 - l) * 0.85);
  float s = 0.030 + 0.006 * sin(uTurn * 3.0);
  float on = max(max(starcut(q - a, s), starcut(q - b, s * 1.3)), max(starcut(q - d, s * 1.7), starcut(q - f, s)));
  on = max(on, max(starcut(q - g, s * 1.2), starcut(q - h, s)));
  return over(c, vec3(1.0, 0.98, 1.0), on * uGather);
}

vec3 scales(vec2 f, float D) {
  vec2 g = f / vec2(0.46, 0.52);
  float edge = max(px * D / uView.w / 0.46 * 1.5, 0.004);
  vec3 c = vec3(0.298, 0.255, 0.549);

  float band = 0.5 + 0.5 * sin(f.x * 1.1 + f.y * 0.5 + sin(f.y * 1.3 + uFlow * 0.2) + uFlow * 0.25);

  for (int j = 0; j <= 1; j++) {
    float row = floor(g.y) + float(j);
    float x = g.x + 0.5 * mod(row, 2.0);
    float col = floor(x);
    vec2 q = vec2(x - col - 0.5, g.y - row);

    float inside = 0.56 - length(vec2(q.x, min(0.0, q.y - 0.35) * 0.75));
    float id = h2(vec2(col, row));
    vec3 k = mix(vec3(0.243, 0.208, 0.478), vec3(0.337, 0.290, 0.604), floor(id * 3.0) / 2.0);
    k = over(k, vec3(0.545, 0.475, 0.827), cut(band - 0.66, 0.02) * 0.55 * (1.0 + 0.4 * uVoice));
    float shine = 0.5 + 0.5 * sin(uFlow * 0.5 + col * 0.8 + row * 0.55);
    k = over(k, vec3(0.690, 0.620, 0.925), cut(0.045 - inside, edge) * (0.45 + 0.35 * shine));
    c = over(c, k, cut(inside, edge));
  }
  return mix(c, vec3(0.420, 0.361, 0.686), smoothstep(6.0, 17.0, D));
}
vec3 place() {
  vec2 S = P - uCam;
  vec3 c;
  if (S.y > 0.0) {

    float e = S.y + 0.013 * sin(S.x * 3.7 + 1.0) + 0.007 * sin(S.x * 8.9) + 0.06 * S.x * S.x;
    c = vec3(0.506, 0.435, 0.741);
    c = over(c, vec3(0.388, 0.333, 0.647), cut(e - 0.05, 0.004));
    c = over(c, vec3(0.286, 0.251, 0.541), cut(e - 0.13, 0.004));
    c = over(c, vec3(0.212, 0.188, 0.443), cut(e - 0.235, 0.004));
    c = over(c, vec3(0.157, 0.141, 0.353), cut(e - 0.35, 0.004));
    c = over(c, vec3(0.118, 0.106, 0.282), cut(e - 0.47, 0.004));
    c = stars(c, 0.052, 3.0, 0.22);
    c = stars(c, 0.13, 17.0, 0.20);

    vec2 m = S - vec2(0.80, 0.335);
    float r = length(m);
    c = over(c, vec3(0.62, 0.55, 0.87), cut(0.0022 - abs(r - 0.150)) * 0.8);
    c = over(c, c * 1.2, cut(0.118 - r));
    c = over(c, vec3(0.957, 0.925, 1.0), cut(min(0.096 - r, length(m + vec2(0.042, -0.026)) - 0.086)));

    c = aurora(c, 2.0, vec3(0.545, 0.545, 0.925), vec3(0.392, 0.361, 0.757));
    c = aurora(c, 1.0, vec3(0.808, 0.659, 0.949), vec3(0.549, 0.455, 0.847));
    c = aurora(c, 0.0, vec3(0.718, 0.855, 0.945), vec3(0.545, 0.596, 0.902));

    if (uGather > 0.01) c = constellation(c);
    if (uWork > 0.01) {

      float n = floor(uFlow * 0.22), k = fract(uFlow * 0.22) * 3.0;
      vec2 q = turn(0.42) * (S - vec2(-1.0 + 2.0 * h1(n), 0.52 - 0.12 * h1(n + 3.0))) + vec2(k * 0.75, 0.0);
      float tail = q.x > 0.0 ? 0.0032 * (1.0 - q.x / 0.22) - abs(q.y) : -1.0;
      c = over(c, vec3(0.97, 0.94, 1.0), max(cut(tail), starcut(q, 0.022)) * uWork * step(k, 1.0) * sin(min(k, 1.0) * 3.1416));
    }
  } else {
    float down = max(-S.y, 0.002);
    float D = uView.w * 1.25 / down;
    c = scales(vec2(uCam.x + (P.x - uCam.x) * D / uView.w - uHer * 0.3, D), D);

    float road = 0.05 + down * 0.10 - abs(S.x - 0.80 * (1.0 - down * 0.4));
    float dash = sin(D * 5.0 + sin(P.x * 40.0) * 0.6 + uFlow * 0.4);
    c = over(c, vec3(0.847, 0.792, 0.984), cut(road + 0.03 * dash, 0.01) * cut(dash - 0.35, 0.2) * smoothstep(0.55, 0.05, down) * 0.55);
    c = over(c, vec3(0.118, 0.098, 0.275), shadow() * 0.7);
  }
  c = crystals(c, 46.0, 0.095, 0.21, vec3(0.710, 0.647, 0.910), vec3(0.545, 0.478, 0.800), vec3(0.459, 0.400, 0.733), 2.0);
  c = crystals(c, 19.0, 0.150, 0.34, vec3(0.604, 0.545, 0.859), vec3(0.412, 0.357, 0.698), vec3(0.314, 0.271, 0.580), 23.0);
  c = crystals(c, 8.6, 0.250, 0.58, vec3(0.447, 0.396, 0.733), vec3(0.243, 0.208, 0.498), vec3(0.169, 0.145, 0.384), 41.0);
  return c + vec3(0.07, 0.05, 0.10) * uBloom * exp(-length(S - vec2(uHer, 0.15)) * 1.8);
}
`;
