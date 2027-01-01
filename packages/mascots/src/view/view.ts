import * as THREE from 'three';
import type { MascotLayout, MascotView, MascotViewOptions } from '../../index';
import { createPlaceLight } from '../character/materials';
import { createWorld } from '../world/world';
import { createBuffer } from './buffer';
import { createCameraRig, type Shot } from './camera';
import { createCast } from './cast';
import { createPace } from './pace';
import { createSharpness } from './sharpness';

const LONGEST = 0.05;
const LONGEST_SPOKEN = 0.1;
const HINT = 0.2;
const LEAST_HINT = 0.001;
const AFTER_WORDS = 700;
const AFTER_CHANGE = 1300;

const SILENT: ReturnType<MascotViewOptions['mouth']> = { visemes: {}, talking: false };
const loudness = ({ visemes, talking }: typeof SILENT) => (talking ? Math.min(1, Object.values(visemes).reduce((a, b) => a + b, 0)) : 0);

const webgl = (canvas: HTMLCanvasElement) => new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });

export function createMascotView(canvas: HTMLCanvasElement, { moves, mouth, onStatus }: MascotViewOptions, createRenderer = webgl): MascotView {
  const renderer = createRenderer(canvas);
  renderer.setClearColor(0x000000, 0);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
  const cameraRig = createCameraRig(camera);
  const place = createPlaceLight();
  const world = createWorld();

  let layout: MascotLayout = { kind: 'off', width: 1, height: 1, scale: 700, x: 0, crown: 0 };
  let clock = 0;
  let stale = true;
  const sharpness = createSharpness();
  const buffer = createBuffer(renderer);
  let heard = SILENT;
  let shot: Shot | null = null;
  let running = false;
  let unseen = true;
  let covered = false;
  let lost = false;
  let disposed = false;
  let ratioQuery: MediaQueryList | null = null;

  const project = (dt: number) => {
    shot = cameraRig.project(layout, dt, clock, moves());
    return shot;
  };
  const cast = createCast({
    renderer,
    camera,
    place,
    world,
    moves,
    layout: () => layout,
    shot: () => shot ?? project(0),
    onStatus: (status) => {
      if (!buffer.empty()) onStatus(status);
    },
    onChange: () => {
      stale = true;
      sync();
    },
  });

  function paint(p: Shot, dt: number) {
    fit();
    if (buffer.empty()) return;
    stale = false;
    unseen = false;
    world.backdrop.visible = layout.kind !== 'bust';
    if (world.backdrop.visible) {
      const at = cast.at();
      world.draw(renderer, {
        width: layout.width,
        height: layout.height,
        ratio: Math.min(window.devicePixelRatio || 1, buffer.ratio()),
        scale: p.scale,
        x: p.ax + (at ?? p.x) * p.scale,
        home: layout.home ?? layout.x,
        horizon: p.ay,
        d: p.d,
        camX: p.ox,
        camY: p.oy,
        hint: layout.kind === 'companion' ? Math.max(LEAST_HINT, layout.hint ?? HINT) : 0,
      }, moves() ? dt : Infinity);
    }
    cast.draw(buffer.held());
  }

  function render(dt: number, animate: boolean) {
    const p = project(dt);
    if (animate) {
      cast.advance(dt);
      world.update(moves() ? dt : Infinity, moves(), loudness(heard));
    }
    cast.animate(dt, clock, heard.visemes, heard.talking);
    paint(p, dt);
  }

  function move(dt: number) {
    clock += dt;
    if (heard.talking) pace.lively(AFTER_WORDS);
    if (cast.changing()) pace.lively(AFTER_CHANGE);
    const p = project(dt);
    cast.advance(dt);
    world.update(dt, true, loudness(heard));
    if (cast.animate(dt, clock, heard.visemes, heard.talking) === 'lively') pace.lively(AFTER_WORDS / 2);
    paint(p, dt);
  }

  function hold(dt: number) {
    const p = project(dt);
    const motion = cast.animate(dt, clock, heard.visemes, heard.talking);
    if (motion !== 'resting') pace.lively(AFTER_WORDS / 2);
    if (motion === 'settling') return;
    const swapped = cast.advance(dt);
    world.update(Infinity, false, 0);
    if (stale || swapped || motion !== 'resting') paint(p, dt);
  }

  function frame(real: number, late: boolean, behind: boolean) {
    const dt = Math.min(LONGEST, Math.max(0.001, real));
    heard = cast.drawn() ? mouth(Math.min(LONGEST_SPOKEN, Math.max(0, real))) : SILENT;
    if (moves()) {
      stale = true;
      move(dt);
    } else hold(dt);
    const spare = sharpness.spare({ seconds: real, late, behind, swapping: cast.swapping() }, window.devicePixelRatio || 1, layout.width, layout.height);
    if (spare === 'world') world.ease();
    else if (spare === 'sharpness') stale = true;
  }

  const pace = createPace(frame);

  const visible = () => !disposed && !lost && !buffer.empty() && !covered && layout.kind !== 'off' && !document.hidden;

  function sync() {
    if (disposed) return;
    const should = visible() && cast.busy();
    if (!should) unseen = true;
    if (should === running) return;
    running = should;
    stale = true;
    sharpness.rest();
    pace.lively(AFTER_CHANGE);
    pace.run(should);
    if (!should && !lost && !cast.busy()) {
      renderer.setRenderTarget(null);
      renderer.clear();
    }
  }

  function fit() {
    if (layout.kind === 'off') return false;
    const fitted = buffer.fit(layout, sharpness.ratio(window.devicePixelRatio || 1, layout.width, layout.height));
    if (fitted === 'empty') {
      sync();
      onStatus({ state: 'failed', error: new Error('The graphics context gave an empty drawing buffer') });
    }
    return fitted === 'sized';
  }

  function onRatio() {
    watchRatio();
    if (fit() && running) render(0, false);
  }

  function watchRatio() {
    ratioQuery?.removeEventListener('change', onRatio);
    ratioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    ratioQuery.addEventListener('change', onRatio);
  }

  function onLost(event: Event) {
    event.preventDefault();
    lost = true;
    sync();
    onStatus({ state: 'suspended' });
  }

  function onRestored() {
    lost = false;
    buffer.reset();
    fit();
    cast.report();
    sync();
  }

  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  document.addEventListener('visibilitychange', sync);
  watchRatio();

  return {
    want(id) {
      if (disposed) return;
      const retry = buffer.empty();
      if (retry) buffer.reset();
      cast.want(id);
      pace.lively(AFTER_CHANGE);
      sync();
      if (!retry) return;
      fit();
      cast.report();
    },
    prepare(id) {
      if (!disposed) cast.prepare(id);
    },
    setLayout(next) {
      if (disposed) return;
      const before = layout;
      layout = { ...next };
      stale = true;
      pace.lively(AFTER_CHANGE);
      const resized = layout.kind !== 'off' && (fit() || before.kind === 'off');
      const moved = before.kind !== layout.kind && layout.kind !== 'off';
      if (layout.kind !== 'off') project(0);
      if (moved) cast.relocate(unseen);
      sync();
      cast.follow();
      if (running && (resized || moved)) render(moved ? 1 / 60 : 0, moved);
    },
    cover(on) {
      covered = on;
      sync();
    },
    mood(mood) {
      world.mood(mood);
      stale = true;
      pace.lively(AFTER_CHANGE);
    },
    act(act) {
      cast.play(act);
      pace.lively(AFTER_CHANGE);
    },
    look(x, y) {
      cameraRig.look(x, y);
      if (moves()) pace.lively(AFTER_CHANGE);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      pace.run(false);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      document.removeEventListener('visibilitychange', sync);
      ratioQuery?.removeEventListener('change', onRatio);
      cast.dispose();
      world.dispose();
      const context = renderer.getContext().getExtension('WEBGL_lose_context');
      renderer.dispose();
      setTimeout(() => {
        if (!canvas.isConnected) context?.loseContext();
      }, 0);
    },
  };
}
