import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as THREE from 'three';
import type { MascotId, MascotStatus } from '../../index';
import { createPlaceLight } from '../character/materials';
import type { createWorld } from '../world/world';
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
  const scissors: number[][] = [];
  const renderer = {
    initTexture() {},
    async compileAsync() {},
    render() {},
    setScissorTest() {},
    setScissor(...box: number[]) {
      scissors.push(box);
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
    shot: () => ({ x: 0, ax: 400, ay: 500, eye: 1.4, d: 3, scale: 300, ox: 0, oy: 0 }),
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
  return { cast, next, show, bodies, scissors };
}

test('the two halves of a swap stay inside a buffer smaller than asked', async () => {
  const { cast, next, show, scissors } = stage();
  await show('claude');
  cast.want('astra');
  expect(await next()).toBe('loading astra');
  expect(await next()).toBe('shown astra');

  cast.draw({ width: 0.5, height: 0.8 });

  const [under, over] = scissors;
  expect([under[2], over[2]]).toEqual([400, 400]);
  expect(over[1]).toBe(under[3]);
  expect(under[3] + over[3]).toBeCloseTo(480, 6);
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

    held.delete('astra');
    await show('claude');
    expect([cast.drawn(), bodies()]).toEqual([true, 1]);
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
});
