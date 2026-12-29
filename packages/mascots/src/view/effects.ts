import * as THREE from 'three';

const PLAIN = 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const WITH_UV = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

const LINE = `
  uniform float uK; uniform float uTime; uniform float uReach; uniform vec3 uColour; varying vec2 vP;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
  void main() {
    float x = vP.x / (0.8 * uReach);
    float thin = max(0.0, 1.0 - x * x);
    float core = 1.0 - smoothstep(0.010 * thin, 0.022 * thin + 0.0005, abs(vP.y));
    float under = vP.y < 0.0 ? exp(vP.y * 13.0) * 0.5 * thin * thin : exp(-vP.y * 34.0) * 0.5 * thin * thin;
    vec2 g = vec2(vP.x * 15.0, (vP.y + uTime * 0.16) * 15.0);
    vec2 cell = floor(g);
    float r = hash(cell);
    vec2 q = fract(g) - 0.5 - 0.3 * (vec2(hash(cell + 7.0), hash(cell + 13.0)) - 0.5);
    float near = clamp(1.0 + vP.y * 2.4, 0.0, 1.0) * step(vP.y, 0.03);
    float size = 0.42 * step(0.6, r) * near * (0.55 + 0.45 * sin(uTime * 9.0 + r * 40.0)) * smoothstep(0.0, 0.35, thin);
    vec2 d = abs(q);
    float star = 1.0 - smoothstep(0.0, 0.05, sqrt(d.x) + sqrt(d.y) - sqrt(max(size, 0.0)) * 1.05);
    star *= step(0.02, size);
    float a = max(max(core, under), star) * uK;
    if (a < 0.004) discard;
    gl_FragColor = vec4(mix(uColour, vec3(1.0), 0.55 * max(core, star)), a);
    #include <colorspace_fragment>
  }`;

const GLOW = `
  uniform float uK; uniform float uTime; uniform vec3 uColour; varying vec2 vUv;
  void main() {
    vec2 p = (vUv * 2.0 - 1.0) * vec2(1.5, 1.15);
    gl_FragColor = vec4(uColour, exp(-dot(p, p) * 2.2) * (0.2 + 0.07 * sin(uTime * 2.4)) * uK);
    #include <colorspace_fragment>
  }`;

function createSprite(width: number, height: number, vertexShader: string, fragmentShader: string) {
  const uniforms = { uK: { value: 0 }, uTime: { value: 0 }, uReach: { value: 1 }, uColour: { value: new THREE.Color() } };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false });
  const geometry = new THREE.PlaneGeometry(width, height);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  return {
    mesh,
    uniforms,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export function createLine() {
  const line = createSprite(1.6, 1.2, PLAIN, LINE);
  line.mesh.renderOrder = 20;
  return line;
}

export const createGlow = () => createSprite(1.75, 2.2, WITH_UV, GLOW);
