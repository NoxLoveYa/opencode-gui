import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { createMaterial, createOutlineMaterial, createPlaceLight } from './materials';

const table = { cloth: { lit: '#aaaaaa', shade: '#555555', outline: '#000000' } };

interface Patched {
  onBeforeCompile(shader: { vertexShader: string; fragmentShader: string; uniforms: object }, renderer?: never): void;
  dispose(): void;
}

function compiled(material: Patched, kind: 'toon' | 'basic') {
  const { vertexShader, fragmentShader } = THREE.ShaderLib[kind];
  const shader = { vertexShader, fragmentShader, uniforms: {} };
  material.onBeforeCompile(shader);
  material.dispose();
  return shader;
}

test.each([
  ['perspective', new THREE.PerspectiveCamera(30, 1.3, 0.1, 40)],
  ['orthographic', new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40)],
])('a covered piece gets the depth of a point pushed back, through a %s camera', (_, { projectionMatrix }) => {
  const { vertexShader } = compiled(createMaterial(createPlaceLight(), table, 'cloth', { covered: true }), 'toon');
  const [, farther, depth] = vertexShader.match(/float farther = ([^;]+);\s*gl_Position\.z = ([^;]+);/) ?? [];
  const injected = new Function('mvPosition', 'behind', 'projectionMatrix', 'gl_Position', `const farther = ${farther}; return ${depth};`);
  const columns = [0, 4, 8, 12].map((at) => projectionMatrix.elements.slice(at, at + 4));
  const point = new THREE.Vector4(0.04, 0.06, -3, 1);
  const drawn = point.clone().applyMatrix4(projectionMatrix);
  const pushed = point.clone().setZ(point.z - 0.012).applyMatrix4(projectionMatrix);

  expect(injected(point, { x: 0.012 }, columns, drawn) / drawn.w).toBeCloseTo(pushed.z / pushed.w, 10);
});

test('every change to the shaders of three still finds its place', () => {
  const cloth = compiled(createMaterial(createPlaceLight(), table, 'cloth', { covered: true }), 'toon');
  expect(cloth.vertexShader).toContain('attribute vec2 behind;');
  expect(cloth.vertexShader).toContain('mvPosition.z - behind.x');
  expect(cloth.fragmentShader).toContain('uniform vec3 uPlaceLit;');
  expect(cloth.fragmentShader).toContain('outgoingLight = diffuseColor.rgb');

  const outline = compiled(createOutlineMaterial(table, 'cloth', 1, true), 'basic');
  expect(outline.vertexShader).toContain('uniform float uOutlineWidth;');
  expect(outline.vertexShader).toContain('transformed += normalize(objectNormal)');
  expect(outline.vertexShader).toContain('mvPosition.z - behind.y');
});
