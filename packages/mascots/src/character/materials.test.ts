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
