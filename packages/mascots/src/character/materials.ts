import * as THREE from 'three';
import type { BakedMaterials } from '../baked/types';

const OUTLINE_WIDTH = 0.0022;
const TURN = 0.08;
const SOFT = 0.02;

const LIGHT = new THREE.Vector3(-0.4, 0.55, 0.73).normalize();

export function createPlaceLight() {
  return {
    lit: { value: new THREE.Color(1, 1, 1) },
    shade: { value: new THREE.Color(1, 1, 1) },
    rim: { value: new THREE.Color(0, 0, 0) },
    rimFrom: { value: new THREE.Vector3(0.7, 0.45, 0) },
  };
}

export type PlaceLight = ReturnType<typeof createPlaceLight>;

function pushBack(vertexShader: string, by: 'behind.x' | 'behind.y') {
  return vertexShader
    .replace('void main() {', 'attribute vec2 behind;\nvoid main() {')
    .replace(
      '#include <project_vertex>',
      '#include <project_vertex>\n' +
        `float farther = mvPosition.z - ${by};\n` +
        'gl_Position.z = (projectionMatrix[2][2] * farther + projectionMatrix[3][2]) * gl_Position.w / (projectionMatrix[2][3] * farther + projectionMatrix[3][3]);',
    );
}

interface ToonLook {
  turn?: number;
  soft?: number;
  rimPart: number;
  lined?: boolean;
  covered?: boolean;
}

function toon(place: PlaceLight, lit: string, shade: string, look: ToonLook, parameters: THREE.MeshToonMaterialParameters) {
  const { turn = TURN, soft = SOFT, rimPart, lined = false, covered = false } = look;
  const material = new THREE.MeshToonMaterial({ color: lit, ...parameters });
  const a = new THREE.Color(lit);
  const b = new THREE.Color(shade);
  const tint = new THREE.Color(b.r / Math.max(a.r, 1e-4), b.g / Math.max(a.g, 1e-4), b.b / Math.max(a.b, 1e-4));
  if (lined || covered) material.customProgramCacheKey = () => `cloth ${lined ? 'lined' : ''} ${covered ? 'covered' : ''}`;
  material.onBeforeCompile = (shader) => {
    if (covered) shader.vertexShader = pushBack(shader.vertexShader, 'behind.x');
    shader.uniforms.uShadeTint = { value: tint };
    shader.uniforms.uLight = { value: LIGHT };
    shader.uniforms.uPlaceLit = place.lit;
    shader.uniforms.uPlaceShade = place.shade;
    shader.uniforms.uRim = place.rim;
    shader.uniforms.uRimFrom = place.rimFrom;
    shader.uniforms.uRimPart = { value: rimPart };
    shader.uniforms.uTurn = { value: new THREE.Vector2(turn - soft, turn + soft) };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uPlaceLit;\nuniform vec3 uPlaceShade;\nuniform vec3 uRim;\nuniform vec3 uRimFrom;\nuniform float uRimPart;\nuniform vec3 uShadeTint;\nuniform vec3 uLight;\nuniform vec2 uTurn;\nvoid main() {')
      .replace(
        '#include <opaque_fragment>',
        'float lit = smoothstep(uTurn.x, uTurn.y, dot(normal, uLight));\n' +
          (lined ? 'if (!gl_FrontFacing) lit = 0.0;\n' : '') +
          'outgoingLight = diffuseColor.rgb * mix(uShadeTint * uPlaceShade, uPlaceLit, lit) + totalEmissiveRadiance;\n' +
          'float edge = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));\n' +
          'float rim = smoothstep(0.56, 0.7, edge) * smoothstep(0.1, 0.4, dot(normal, uRimFrom)) * uRimPart;\n' +
          (lined ? 'if (!gl_FrontFacing) rim = 0.0;\n' : '') +
          'outgoingLight += (diffuseColor.rgb * 0.7 + 0.3) * uRim * rim;\n' +
          '#include <opaque_fragment>',
      );
  };
  return material;
}

const rimPartOf = (name: string) => (name === 'skin' ? 0.35 : 1);

export function createMaterial(
  place: PlaceLight,
  materials: BakedMaterials,
  name: string,
  { map = null, doubleSide = false, lined = false, covered = false, rim = true }: { map?: THREE.Texture | null; doubleSide?: boolean; lined?: boolean; covered?: boolean; rim?: boolean } = {},
) {
  const def = materials[name];
  if (!def) throw new Error(`unknown material: ${name}`);
  return toon(place, def.lit, def.shade, { turn: def.turn, soft: def.soft, rimPart: rim ? rimPartOf(name) : 0, lined, covered }, {
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    map,
    vertexColors: Boolean(def.gradient),
  });
}

export function createOutlineMaterial(materials: BakedMaterials, name: string, scale: number, covered: boolean) {
  const material = new THREE.MeshBasicMaterial({ color: materials[name].outline, side: THREE.BackSide });
  const width = OUTLINE_WIDTH * scale;
  material.customProgramCacheKey = () => (covered ? 'covered outline' : 'outline');
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineWidth = { value: width };
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'uniform float uOutlineWidth;\nvoid main() {')
      .replace(
        '#include <project_vertex>',
        '#ifdef USE_SKINNING\ntransformed += normalize(objectNormal) * uOutlineWidth;\n#endif\n#include <project_vertex>',
      );
    if (covered) shader.vertexShader = pushBack(shader.vertexShader, 'behind.y');
  };
  return material;
}

export function gradientColors(position: Float32Array, stops: { y: number; color: string }[]): Float32Array {
  const colors = new Float32Array(position.length);
  const color = new THREE.Color();
  const next = new THREE.Color();
  const palette = stops.map((stop) => new THREE.Color(stop.color));
  for (let i = 0; i < position.length; i += 3) {
    const y = position[i + 1];
    const above = stops.findIndex((stop) => y <= stop.y);
    if (above === 0) color.copy(palette[0]);
    else if (above < 0) color.copy(palette[palette.length - 1]);
    else {
      const t = (y - stops[above - 1].y) / (stops[above].y - stops[above - 1].y);
      color.copy(palette[above - 1]).lerp(next.copy(palette[above]), t);
    }
    color.toArray(colors, i);
  }
  return colors;
}
