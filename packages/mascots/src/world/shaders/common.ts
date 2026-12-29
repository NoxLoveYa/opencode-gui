export const COMMON = `uniform vec4 uView;
uniform vec2 uCam;
uniform float uT;
uniform float uFlow;
uniform float uTurn;
uniform float uGather;
uniform float uWork;
uniform float uHold;
uniform float uCool;
uniform float uBloom;
uniform float uVoice;
uniform float uFront;
uniform float uHer;
uniform vec3 uRim;

vec2 P;
float px;
const float TAU = 6.2831853;

float h1(float n) { return fract(sin(n * 127.1 + 3.7) * 43758.5453); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 h22(vec2 p) { return vec2(h2(p), h2(p + 19.19)); }
float n1(float x) { float i = floor(x), f = x - i; f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }

float cut(float d, float w) { return clamp(d / w + 0.5, 0.0, 1.0); }
float cut(float d) { return clamp(d / px + 0.5, 0.0, 1.0); }
mat2 turn(float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }

vec2 layer(float D) { return P - uCam * (1.0 - uView.w / D); }
float star4(vec2 q, float r) { q = abs(q); return sqrt(max(r, 0.0)) - sqrt(q.x) - sqrt(q.y); }
float starcut(vec2 q, float r) { return clamp(star4(q, r) / sqrt(px) * 1.6 + 0.2, 0.0, 1.0); }
vec3 over(vec3 c, vec3 k, float a) { return mix(c, k, clamp(a, 0.0, 1.0)); }

const vec2 THOUGHT = vec2(-0.56, 0.33);
vec4 orbit(int i) {
  float n = float(i);
  float r = mix(0.5, 0.05 + 0.017 * n, uGather);
  float a = uTurn * (1.5 - n * 0.07) + n * 2.39;
  vec2 c = THOUGHT + vec2(cos(a), sin(a) * 0.62) * r;
  return vec4(layer(5.0) - vec2(uHer, 0.0) - c, n, uGather);
}

float shadow() {
  vec2 g = (P - vec2(uHer + 0.22, -0.74)) / vec2(0.46, 0.12);
  return cut(1.0 - length(g + vec2(g.y * 0.7, 0.0)), 0.05);
}
vec3 place();
void main() {
  P = (gl_FragCoord.xy - uView.xy) / uView.z;
  px = 1.0 / uView.z;
  float edge = uFront + 0.03 * sin(P.x * 5.0 + uT * 2.0) + 0.016 * sin(P.x * 13.0 - uT * 3.0) - P.y;
  float there = cut(edge);
  if (there <= 0.0) discard;
  vec3 c = place();
  float away = length((P - vec2(uHer, 0.0)) * vec2(0.8, 1.0));

  c *= 1.0 - 0.34 * uHold * smoothstep(0.3, 1.0, away);

  float grey = dot(c, vec3(0.3, 0.55, 0.15));
  c = mix(c, grey * vec3(0.82, 0.92, 1.12), 0.45 * uCool) * (1.0 - 0.24 * uCool);

  c *= mix(1.0, 0.72, smoothstep(-0.35, -0.85, P.y));
  c = mix(c, uRim, (1.0 - smoothstep(0.004, 0.02, edge)) * 0.9);
  c += (h2(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(c, there);
}
`;
