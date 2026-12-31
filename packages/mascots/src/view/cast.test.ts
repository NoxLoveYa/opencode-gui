import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as THREE from 'three';
import type { MascotId, MascotStatus } from '../../index';
import { createPlaceLight } from '../character/materials';
import type { createWorld } from '../world/world';
import { createBuffer } from './buffer';
import { createCast } from './cast';

const ASSETS = join(import.meta.dir, '../../assets');
const real = { fetch: globalThis.fetch, createImageBitmap: globalThis.createImageBitmap };
const held = new Map<string, Promise<Response>>();

const file = (name: string) => new Response(readFileSync(join(ASSETS, name)));
const missing = () => new Response(null, { status: 404 });

beforeAll(() => {
  globalThis.fetch = Object.assign(async (input: string | URL | Request) => {
    const name = basename(String(input));
    return await (held.get(name.replace('.bin', '')) ?? file(name));
  }, { preconnect: real.fetch.preconnect });
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
});

afterAll(() => {
  Object.assign(globalThis, real);
});

/** A cast on a renderer that draws nothing; `next` resolves with the status that follows. */
function stage() {
  const seen: MascotStatus[] = [];
  let taken = 0;
  let waiting: (() => void) | null = null;
  const world = {
    backdrop: new THREE.Group(),
    clear() {},
    show() {},
    fade() {},
    rise() {},
    async ready() {},
  };
  const canvas = { width: 0, height: 0 };
  const renders: (number[] | null)[] = [];
  const scissor = { on: false, box: [0, 0, 0, 0] };
  const seenBySwap = { viewport: [0, 0, 0, 0], share: { width: 1, height: 1 }, above: 500 };
  let ratio = 1;
  const pixels = (box: number[]) => box.map((length) => Math.round(length * ratio));
  const gl = {
    MAX_TEXTURE_SIZE: 1,
    MAX_RENDERBUFFER_SIZE: 2,
    MAX_VIEWPORT_DIMS: 3,
    drawingBufferWidth: 0,
    drawingBufferHeight: 0,
    isContextLost: () => false,
    getParameter: (name: number) => (name === 3 ? [16384, 16384] : 16384),
  };
  const renderer = {
    domElement: canvas,
    getContext: () => gl,
    getPixelRatio: () => ratio,
    setDrawingBufferSize(width: number, height: number, next: number) {
      ratio = next;
      canvas.width = Math.floor(width * next);
      canvas.height = Math.floor(height * next);
      gl.drawingBufferWidth = Math.floor(canvas.width * seenBySwap.share.width);
      gl.drawingBufferHeight = Math.floor(canvas.height * seenBySwap.share.height);
    },
    setViewport(...box: number[]) {
      seenBySwap.viewport = pixels(box);
    },
    initTexture() {},
    async compileAsync() {},
    render() {
      renders.push(scissor.on ? scissor.box : null);
    },
    setScissorTest(on: boolean) {
      scissor.on = on;
    },
    setScissor(...box: number[]) {
      scissor.box = pixels(box);
    },
  };
  const cast = createCast({
    // SAFETY: a swap without movement only uploads textures and compiles, and a drawn frame sets the two halves and renders.
    renderer: renderer as THREE.WebGLRenderer,
    camera: new THREE.PerspectiveCamera(),
    place: createPlaceLight(),
    // SAFETY: the cast shows, fades and clears the world, and never draws it here.
    world: world as ReturnType<typeof createWorld>,
    moves: () => false,
    layout: () => ({ kind: 'companion', width: 800, height: 600, scale: 300, x: 400, crown: 50 }),
    shot: () => ({ x: 0, ax: 400, ay: seenBySwap.above, eye: 1.4, d: 3, scale: 300, ox: 0, oy: 0 }),
    onStatus: (status) => {
      seen.push(status);
      waiting?.();
    },
    onChange: () => {},
  });
  const next = async () => {
    if (taken === seen.length) await new Promise<void>((resolve) => { waiting = resolve; });
    waiting = null;
    const { state, ...rest } = seen[taken++];
    return 'id' in rest ? `${state} ${rest.id}` : state;
  };
  const show = async (id: MascotId) => {
    cast.want(id);
    expect(await next()).toBe(`loading ${id}`);
    expect(await next()).toBe(`shown ${id}`);
    cast.advance(1);
    // The swap ends on a later microtask; a finished cast has nothing left to report.
    await Promise.resolve();
  };
  const bodies = () => cast.scene.children.length - 3;
  const skip = () => seen.slice(taken, (taken = seen.length));
  return { cast, next, skip, show, bodies, renders, renderer, gl, swap: seenBySwap };
}

test('the viewport is the whole buffer and the two halves of a swap meet and cover it, to the pixel', async () => {
  const { cast, next, show, renders, renderer, gl, swap } = stage();
  await show('claude');
  cast.want('astra');
  expect(await next()).toBe('loading astra');
  expect(await next()).toBe('shown astra');

  const buffer = createBuffer(renderer);
  const wrong: unknown[] = [];
  for (const wanted of [1, 1.2259136212624584, 1.25, 1.5, 2]) {
    for (const share of [1, 0.85, 0.7321]) {
      swap.share = { width: share, height: share };
      for (let extra = 0; extra < 40; extra++) {
        buffer.reset();
        expect(buffer.fit({ width: 800 + extra, height: 600 + extra }, wanted)).toBe('sized');
        swap.above = 440 + extra * 17.3;
        renders.length = 0;
        cast.draw(buffer.held());

        const whole = [0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight];
        const row = swap.above + (1.4 - 3) * 300;
        const seam = Math.round((Math.min(600, Math.max(0, 600 - row)) / 600) * whole[3]);
        const halves = [[0, 0, whole[2], seam], [0, seam, whole[2], whole[3] - seam]].filter((half) => half[3] > 0);
        const drawn = JSON.stringify([swap.viewport, ...renders]);
        if (drawn !== JSON.stringify([whole, ...halves])) wrong.push({ wanted, share, extra, whole, seam, renders: [...renders], viewport: swap.viewport });
      }
    }
  }
  expect(wrong.slice(0, 3)).toEqual([]);
  cast.dispose();
});

describe('a swap whose file does not load', () => {
  test('stops drawing, lets the first mascot go and can bring it back', async () => {
    const { cast, next, show, bodies } = stage();
    await show('claude');
    expect([cast.drawn(), bodies()]).toEqual([true, 1]);

    held.set('astra', Promise.resolve(missing()));
    cast.want('astra');
    expect(await next()).toBe('loading astra');
    expect(await next()).toBe('failed');
    expect([cast.drawn(), cast.busy(), bodies()]).toEqual([false, false, 0]);
    cast.report();
    expect(await next()).toBe('failed');

    held.delete('astra');
    await show('claude');
    expect([cast.drawn(), bodies()]).toEqual([true, 1]);
    cast.report();
    expect(await next()).toBe('shown claude');
    cast.dispose();
  });

  test('says nothing when that mascot is no longer wanted', async () => {
    const { cast, next, show, bodies } = stage();
    await show('claude');

    let answer: (response: Response) => void = () => {};
    held.set('astra', new Promise((resolve) => { answer = resolve; }));
    cast.want('astra');
    expect(await next()).toBe('loading astra');
    cast.want('claude');
    answer(missing());
    held.delete('astra');

    expect(await next()).toBe('shown claude');
    expect([cast.drawn(), bodies()]).toEqual([true, 1]);
    cast.dispose();
  });

  test.each([
    ['the former mascot', 'claude', 'shown claude', [true, 1]],
    ['leaving', null, 'empty', [false, 0]],
  ] as const)('never lets the failure overrule a later choice of %s', async (_, choice, last, left) => {
    let failedFirst = false;
    for (let ticks = 0; !failedFirst && ticks < 100; ticks++) {
      const { cast, next, skip, show, bodies } = stage();
      await show('claude');

      let answer: (response: Response) => void = () => {};
      held.set('astra', new Promise((resolve) => { answer = resolve; }));
      cast.want('astra');
      expect(await next()).toBe('loading astra');
      answer(missing());
      held.delete('astra');
      for (let tick = 0; tick < ticks; tick++) await Promise.resolve();

      failedFirst = skip().some((status) => status.state === 'failed');
      cast.want(choice);
      await new Promise(setImmediate);
      cast.advance(1);
      let said = await next();
      if (said === 'loading claude') said = await next();
      expect(said).toBe(last);
      expect([cast.drawn(), bodies()]).toEqual([...left]);
      cast.report();
      expect(await next()).toBe(last);
      cast.dispose();
    }
    expect(failedFirst).toBe(true);
  });
});
