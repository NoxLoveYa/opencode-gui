export const CLAUDE = `const vec3 SUN = vec3(0.957, 0.776, 0.545);
const vec3 SUNLOW = vec3(0.925, 0.639, 0.404);
const vec3 RAY = vec3(0.875, 0.435, 0.243);

float crest(float x, float i) {
  x = x * (1.5 + i * 0.22) + i * 5.3;
  float s = sin(x) * 0.6 + sin(x * 2.13 + i) * 0.3;

  return s + 0.32 * sin(x + 0.9 * s);
}

float ember(vec2 q, float s) {
  float k = q.y / s;
  if (abs(k) > 1.0) return -s;
  float bend = 0.16 * s * sin(k * 2.2);
  return 0.34 * s * (1.0 - k * k) * (1.0 - 0.42 * k) - abs(q.x - bend) - s * 0.012;
}
vec3 glow(vec3 c, vec2 q, float s, float a) {
  c = over(c, vec3(0.886, 0.392, 0.2), cut(ember(q, s)) * a);
  return over(c, vec3(1.0, 0.824, 0.58), cut(ember(q + vec2(0.0, s * 0.18), s * 0.56)) * a);
}
vec3 embers(vec3 c, float D, float size, float seed, float many) {
  vec2 L = layer(D) - vec2(uHer * 0.4, 0.0);
  L += vec2(0.05 * sin(L.y * 5.0 + uT * 0.6 + seed) - uFlow * 0.05, -uFlow * 0.09);
  vec2 g = L / (size * 8.0) + seed;
  vec2 id = floor(g);
  vec2 r = h22(id + seed);
  if (r.x > many + 0.25 * uBloom + 0.12 * uWork) return c;
  vec2 q = (fract(g) - 0.5 - (r - 0.5) * 0.5) * size * 8.0;
  q = turn(sin(uT * 0.5 + r.y * 9.0) * 0.9 + 0.5) * q;
  return glow(c, q, size * (0.6 + 0.5 * r.y), 0.6 + 0.4 * sin(uT * (0.7 + r.y) + r.y * 40.0));
}
vec3 place() {
  vec2 S = P - uCam;
  vec2 q = S - vec2(uHer * 0.75, 0.16);
  float r = length(q);

  float e = S.y + 0.012 * sin(S.x * 4.3 + uT * 0.11) + 0.007 * sin(S.x * 9.7 - uT * 0.08) + 0.05 * S.x * S.x;
  vec3 c = vec3(0.902, 0.518, 0.349);
  c = over(c, vec3(0.769, 0.365, 0.333), cut(e - 0.065, 0.004));
  c = over(c, vec3(0.596, 0.275, 0.333), cut(e - 0.15, 0.004));
  c = over(c, vec3(0.443, 0.216, 0.329), cut(e - 0.25, 0.004));
  c = over(c, vec3(0.325, 0.176, 0.306), cut(e - 0.36, 0.004));
  c = over(c, vec3(0.235, 0.141, 0.275), cut(e - 0.47, 0.004));

  float k = (atan(q.y, q.x) + uT * 0.012) / TAU * 16.0;
  float beam = abs(fract(k) - 0.5) * 2.0;
  float width = 0.32 + 0.3 * h1(mod(floor(k), 16.0)) + 0.1 * uBloom;
  float reach = 1.0 - smoothstep(0.45, 1.15 + 0.4 * uBloom, r);
  c = over(c, c * 1.16 + vec3(0.07, 0.03, 0.01), cut(width - beam, px * 5.0 / max(r, 0.1)) * reach * (0.75 + 0.5 * uVoice));

  for (int i = 0; i < 3; i++) {
    float n = float(i);
    vec2 L = layer(60.0 - n * 12.0);
    float x = L.x + uFlow * (0.006 + 0.004 * n) + n * 3.1;
    float y = 0.40 - n * 0.115 + 0.02 * sin(x * 1.3 + n);
    float fat = (n1(x * 2.1 + n * 7.0) - 0.42) * 0.055 + 0.006 * sin(x * 21.0);
    vec3 tone = mix(vec3(0.745, 0.361, 0.361), vec3(0.918, 0.549, 0.388), n * 0.5);
    c = over(c, tone, cut(min(L.y - y + 0.012, y + fat - L.y)) * 0.85);
  }

  float big = 0.445 + 0.010 * uVoice + 0.02 * uBloom;
  float ang = atan(q.y, q.x) - uT * 0.018;
  float disc = big + 0.0085 * abs(sin(ang * 21.0)) - 0.006 - r;

  c = over(c, mix(c, SUNLOW, 0.36), cut(big + 0.075 + 0.02 * uVoice - r));
  vec3 face = over(SUN, SUNLOW, cut(-(q.y + 0.10 + 0.012 * sin(q.x * 9.0 + uT * 0.2)), 0.004));
  face = over(face, SUNLOW * vec3(0.98, 0.9, 0.82), cut(-(q.y + 0.24 + 0.01 * sin(q.x * 8.0 - uT * 0.2)), 0.004));
  float slot = floor(ang / TAU * 13.0);
  float id = mod(slot, 13.0);
  float mid = (slot + 0.5 + 0.34 * (h1(id + 4.0) - 0.5)) / 13.0 * TAU;
  float along = r * cos(ang - mid), across = r * abs(sin(ang - mid));
  float len = big * (0.70 + 0.2 * h1(id + 11.0)) + 0.012 * uVoice;
  float ray = (0.021 + 0.007 * h1(id + 2.0)) * (1.0 - 0.42 * along / len) - length(vec2(across, max(0.0, along - len)));
  face = over(face, RAY, cut(ray) * 0.92);
  c = over(c, face, cut(disc));

  for (int i = 0; i < 5; i++) {
    float n = float(i);
    vec2 L = layer(40.0 / (1.0 + n * 1.85)) - vec2(uHer * 0.3, 0.0);
    float under = -n * 0.135 - 0.012 * n * n + (0.032 + 0.009 * n) * crest(L.x, n) - L.y;
    if (under < -px) continue;
    vec3 tone = i == 0 ? vec3(0.612, 0.282, 0.318) : i == 1 ? vec3(0.463, 0.204, 0.290) : i == 2 ? vec3(0.349, 0.161, 0.267) : i == 3 ? vec3(0.255, 0.122, 0.227) : vec3(0.180, 0.090, 0.176);
    vec3 lit = i == 0 ? vec3(0.965, 0.612, 0.392) : i == 1 ? vec3(0.804, 0.400, 0.337) : i == 2 ? vec3(0.596, 0.271, 0.318) : i == 3 ? vec3(0.420, 0.192, 0.294) : vec3(0.298, 0.141, 0.243);
    float wave = 0.5 * sin(L.x * 3.1 + n * 2.0 + under * 5.0) + 0.25 * sin(L.x * 7.3 - n + under * 9.0);

    float s = under * (15.0 - n) + wave - uFlow * 0.10;
    float thick = 0.05 + 0.10 * n1(L.x * 1.7 + floor(s) * 5.1);
    vec3 fill = over(tone, mix(tone, lit, 0.42), cut(thick - abs(fract(s) - 0.5), px * (15.0 - n) * 1.4) * smoothstep(0.30, 0.02, under));

    float near = (L.x - uHer * 0.4) * 1.25;
    fill = over(fill, lit, cut(0.004 + 0.018 * exp(-near * near) * (1.0 + 0.5 * uVoice) + 0.005 * sin(L.x * 5.0 + n) - under));
    c = over(c, fill, cut(under));
  }
  c = over(c, vec3(0.125, 0.063, 0.125), shadow() * 0.75);

  c = embers(c, 14.0, 0.016, 3.0, 0.30);
  c = embers(c, 6.0, 0.024, 11.0, 0.24);
  c = embers(c, 3.4, 0.038, 23.0, 0.12);
  if (uGather > 0.01) for (int i = 0; i < 9; i++) {
    vec4 o = orbit(i);
    c = glow(c, turn(uTurn + o.z) * o.xy, 0.028 + 0.016 * h1(o.z), o.w);
  }
  return c + vec3(0.10, 0.055, 0.02) * uBloom * exp(-r * 2.0);
}
`;
