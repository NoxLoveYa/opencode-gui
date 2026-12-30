import * as THREE from 'three';
import type { MascotId, MascotMood } from '../../index';
import { LIGHT, MOODS, type Mood } from './moods';
import { PLACES } from './places';

const MOST = 1.9e6;
const HERE = 99;
const NOT_YET = -99;

export interface Frame {
  width: number;
  height: number;
  scale: number;
  x: number;
  home: number;
  horizon: number;
  d: number;
  camX: number;
  camY: number;
  hint: number;
}

const VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';

function createBackdrop(sheet: THREE.BufferGeometry, map: THREE.Texture) {
  const uniforms = {
    uMap: { value: map },
    uHint: { value: 0 },
    uFade: { value: 1 },
    uAt: { value: new THREE.Vector2(0.5, 0.5) },
    uSpan: { value: new THREE.Vector2(1, 1) },
  };
  const mesh = new THREE.Mesh(sheet, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }',
    fragmentShader: `
      uniform sampler2D uMap; uniform float uHint; uniform float uFade; uniform vec2 uAt; uniform vec2 uSpan; varying vec2 vUv;
      void main() {
        float a = (uHint > 0.0 ? uHint * smoothstep(1.0, 0.25, length((vUv - uAt) / uSpan)) : 1.0) * uFade;
        float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
        gl_FragColor = max(vec4(0.0), vec4(texture2D(uMap, vUv).rgb * a, a) + (uHint > 0.0 && a > 0.0 ? grain : 0.0));
      }`,
    transparent: false,
    depthTest: false,
    depthWrite: false,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return { mesh, uniforms };
}

export function createWorld() {
  const shared = {
    uT: { value: 30 },
    uFlow: { value: 40 },
    uTurn: { value: 0 },
    uGather: { value: 0 },
    uWork: { value: 0 },
    uHold: { value: 0 },
    uCool: { value: 0 },
    uBloom: { value: 0 },
    uVoice: { value: 0 },
    uHer: { value: 0 },
  };
  const view = { uView: { value: new THREE.Vector4() }, uCam: { value: new THREE.Vector2() } };
  const paint = (id: MascotId) => {
    const uFront = { value: HERE };
    const material = new THREE.ShaderMaterial({
      uniforms: { ...shared, ...view, uFront, uRim: { value: new THREE.Color(LIGHT[id].veil).convertLinearToSRGB() } },
      vertexShader: VERTEX,
      fragmentShader: PLACES[id],
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    return { material, uFront };
  };
  const places = { claude: paint('claude'), astra: paint('astra'), whale: paint('whale') } satisfies Record<MascotId, ReturnType<typeof paint>>;
  const sheet = new THREE.PlaneGeometry(2, 2);
  const camera = new THREE.Camera();
  const mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material> = new THREE.Mesh(sheet, places.claude.material);
  mesh.frustumCulled = false;
  const own = new THREE.Scene();
  own.add(mesh);
  const target = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, generateMipmaps: false });
  const backdrop = createBackdrop(sheet, target.texture);

  let now: MascotId | null = null;
  let before: MascotId | null = null;
  let front = HERE;
  let mood: Mood = MOODS.idle;
  let voice = 0;
  let quality = 1;
  let her: number | null = null;
  const near = (uniform: { value: number }, to: number, dt: number, rate: number) => {
    uniform.value += (to - uniform.value) * (1 - Math.exp(-dt * rate));
  };

  return {
    backdrop: backdrop.mesh,
    async ready(renderer: THREE.WebGLRenderer) {
      for (const { material } of Object.values(places)) {
        const scene = new THREE.Scene();
        const probe = new THREE.Mesh(sheet, material);
        probe.frustumCulled = false;
        scene.add(probe);
        await renderer.compileAsync(scene, camera);
      }
    },
    show(id: MascotId) {
      backdrop.uniforms.uFade.value = 1;
      if (id === now) return;
      before = now;
      now = id;
      front = before ? NOT_YET : HERE;
    },
    clear() {
      now = null;
      before = null;
    },
    fade(k: number) {
      backdrop.uniforms.uFade.value = k;
    },
    rise(k: number, bottom: number, top: number) {
      if (!before) return;
      front = bottom - 0.08 + k * (top - bottom + 0.16);
      if (k < 1) return;
      front = HERE;
      before = null;
    },
    mood(name: MascotMood) {
      const next: Mood = MOODS[name];
      if (name === 'done' && mood !== next) shared.uBloom.value = 1;
      mood = next;
    },
    ease() {
      quality = Math.max(0.25, quality * 0.65);
    },
    update(dt: number, moves: boolean, loud: number) {
      const go = moves ? dt : 0;
      shared.uT.value += go * mood.pace;
      shared.uFlow.value += go * (mood.drift + 0.6 * shared.uBloom.value);
      shared.uTurn.value += go * shared.uGather.value;
      near(shared.uGather, mood.gather ?? 0, dt, mood.gather ? 0.9 : 1.8);
      near(shared.uWork, mood.work ?? 0, dt, 1.2);
      near(shared.uHold, mood.hold ?? 0, dt, 2.2);
      near(shared.uCool, mood.cool ?? 0, dt, 2.4);
      near(shared.uBloom, 0, dt, moves ? 0.9 : 50);
      voice += (loud - voice) * (1 - Math.exp(-dt * (loud > voice ? 14 : 5)));
      shared.uVoice.value = moves ? voice : 0;
    },
    draw(renderer: THREE.WebGLRenderer, p: Frame, dt: number) {
      if (!now) return;
      const ratio = Math.min(renderer.getPixelRatio(), Math.sqrt((MOST * quality) / (p.width * p.height))) * (p.hint ? 0.5 : 1);
      const w = Math.max(2, Math.round(p.width * ratio));
      const h = Math.max(2, Math.round(p.height * ratio));
      if (target.width !== w || target.height !== h) target.setSize(w, h);
      const goal = p.home + (p.x - p.home) * 0.5;
      her = her === null || p.hint ? goal : her + (goal - her) * (1 - Math.exp(-dt * 2.6));
      shared.uHer.value = (p.x - her) / p.scale;
      view.uView.value.set(her * ratio, (p.height - p.horizon) * ratio, p.scale * ratio, p.d);
      view.uCam.value.set(p.camX, p.camY);
      const u = backdrop.uniforms;
      u.uHint.value = p.hint;
      u.uAt.value.set(p.x / p.width, 1 - (p.horizon - 0.02 * p.scale) / p.height);
      u.uSpan.value.set((0.46 * p.scale) / p.width, (0.72 * p.scale) / p.height);
      const old = renderer.getRenderTarget();
      const clears = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setRenderTarget(target);
      for (const id of [before, now]) {
        if (!id) continue;
        places[id].uFront.value = id === now ? front : HERE;
        mesh.material = places[id].material;
        renderer.render(own, camera);
      }
      renderer.setRenderTarget(old);
      renderer.autoClear = clears;
    },
    dispose() {
      target.dispose();
      sheet.dispose();
      for (const { material } of Object.values(places)) material.dispose();
      backdrop.mesh.material.dispose();
    },
  };
}
