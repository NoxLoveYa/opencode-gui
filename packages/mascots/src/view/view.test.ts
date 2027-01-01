import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as THREE from 'three';
import type { MascotLayout } from '../../index';
import { createMascotView } from './view';

const ASSETS = join(import.meta.dir, '../../assets');
const FRAME = 1000 / 60;
const painted: THREE.Vector3[] = [];

function drawsNothing(canvas: { width: number; height: number }) {
  let ratio = 1;
  let target: THREE.WebGLRenderTarget | null = null;
  const gl = {
    MAX_TEXTURE_SIZE: 1,
    MAX_RENDERBUFFER_SIZE: 2,
    MAX_VIEWPORT_DIMS: 3,
    drawingBufferWidth: 0,
    drawingBufferHeight: 0,
    isContextLost: () => false,
    getParameter: (name: number) => (name === 3 ? [16384, 16384] : 16384),
    getExtension: () => null,
  };
  return {
    domElement: canvas,
    getContext: () => gl,
    getPixelRatio: () => ratio,
    getRenderTarget: () => target,
    setRenderTarget(next: THREE.WebGLRenderTarget | null) {
      target = next;
    },
    setDrawingBufferSize(width: number, height: number, next: number) {
      ratio = next;
      gl.drawingBufferWidth = canvas.width = Math.floor(width * next);
      gl.drawingBufferHeight = canvas.height = Math.floor(height * next);
    },
    setClearColor() {},
    setViewport() {},
    setScissorTest() {},
    setScissor() {},
    initTexture() {},
    clear() {},
    dispose() {},
    async compileAsync() {},
    render(scene: THREE.Scene) {
      const hand = target ? undefined : scene.getObjectByName('rightHand');
      if (hand) painted.push(hand.getWorldPosition(new THREE.Vector3()));
    },
  };
}

let now = 1000;
const queued = new Map<number, (time: number) => void>();
let asked = 0;
const globals = {
  document: Object.assign(new EventTarget(), { hidden: false }),
  window: { devicePixelRatio: 1, matchMedia: () => new EventTarget() },
  requestAnimationFrame: (run: (time: number) => void) => {
    queued.set(++asked, run);
    return asked;
  },
  cancelAnimationFrame: (id: number) => queued.delete(id),
  createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
  fetch: async (input: string | URL | Request) => new Response(readFileSync(join(ASSETS, basename(String(input))))),
};
const saved = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const random = Math.random;

beforeAll(() => {
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  spyOn(performance, 'now').mockImplementation(() => now);
  Math.random = () => 0.5;
});

afterAll(() => {
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  Math.random = random;
});

function tick(frames: number) {
  for (let i = 0; i < frames; i++) {
    now += FRAME;
    const due = [...queued.values()];
    queued.clear();
    for (const run of due) run(now);
  }
}

const latest = () => painted[painted.length - 1];

function nextPaint() {
  const before = painted.length;
  for (let i = 0; i < 4 && painted.length === before; i++) tick(1);
  expect(painted.length).toBeGreaterThan(before);
  return painted[before];
}

const stage: MascotLayout = { kind: 'stage', width: 1200, height: 800, scale: 350, x: 600, crown: 50 };
const companion: MascotLayout = { ...stage, kind: 'companion' };

test('a new kind of layout puts her straight into the new pose only while she has not been painted again', async () => {
  let shown = () => {};
  const arrived = new Promise<void>((resolve) => { shown = resolve; });
  const canvas = Object.assign(new EventTarget(), { width: 1, height: 1, isConnected: true });
  const options = {
    moves: () => true,
    mouth: () => ({ visemes: {}, talking: false }),
    onStatus: (status: { state: string }) => { if (status.state === 'shown') shown(); },
  };
  // SAFETY: the view only listens on the canvas and reads whether it is connected, and the stub has every renderer method it calls.
  const view = createMascotView(canvas as HTMLCanvasElement, options, (on) => drawsNothing(on) as THREE.WebGLRenderer);
  view.setLayout(stage);
  view.want('claude');
  await arrived;
  tick(150);
  const old = latest();

  view.cover(true);
  view.act('think');
  view.cover(false);
  view.setLayout(companion);
  const first = latest();
  tick(120);
  const settled = latest();
  expect(old.distanceTo(settled)).toBeGreaterThan(0.1);
  expect(first.distanceTo(settled)).toBeLessThan(0.03);

  view.act('wait');
  view.setLayout(stage);
  expect(latest().distanceTo(settled)).toBeLessThan(0.03);
  expect(nextPaint().distanceTo(settled)).toBeLessThan(0.03);
  view.dispose();
}, 60_000);
