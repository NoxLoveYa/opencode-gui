import * as THREE from 'three';
import type { MascotLayout, MascotView, MascotViewOptions } from '../../index';
import { createPlaceLight } from '../character/materials';
import { createWorld } from '../world/world';
import { createCameraRig, type Shot } from './camera';
import { createCast } from './cast';

const MOST_PIXELS = 5.2e6;
const SLOW = 21;
const LONGEST = 0.05;
const LONGEST_SPOKEN = 0.1;
const HINT = 0.2;
const LEAST_HINT = 0.001;

const SILENT: ReturnType<MascotViewOptions['mouth']> = { visemes: {}, talking: false };
const loudness = ({ visemes, talking }: typeof SILENT) => (talking ? Math.min(1, Object.values(visemes).reduce((a, b) => a + b, 0)) : 0);

export function createMascotView(canvas: HTMLCanvasElement, { moves, mouth, onStatus }: MascotViewOptions): MascotView {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 40);
  const cameraRig = createCameraRig(camera);
  const place = createPlaceLight();
  const world = createWorld();

  let layout: MascotLayout = { kind: 'off', width: 1, height: 1, scale: 700, x: 0, crown: 0 };
  let clock = 0;
  let last = 0;
  let slow = 0;
  let heard = SILENT;
  let shot: Shot | null = null;
  let size = '';
  let running = false;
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
    onStatus,
    onChange: () => sync(),
  });

  function render(dt: number, animate: boolean) {
    const p = project(dt);
    if (animate) cast.advance(dt);
    world.backdrop.visible = layout.kind !== 'bust';
    if (animate) world.update(dt, moves(), loudness(heard));
    if (world.backdrop.visible) {
      const at = cast.at();
      world.draw(renderer, {
        width: layout.width,
        height: layout.height,
        scale: p.scale,
        x: p.ax + (at ?? p.x) * p.scale,
        home: layout.home ?? layout.x,
        horizon: p.ay,
        d: p.d,
        camX: p.ox,
        camY: p.oy,
        hint: layout.kind === 'companion' ? Math.max(LEAST_HINT, layout.hint ?? HINT) : 0,
      }, dt);
    }
    cast.animate(dt, clock, heard.visemes, heard.talking);
    cast.draw();
  }

  function frame(now: number) {
    const real = last ? (now - last) / 1000 : 0.016;
    last = now;
    const dt = Math.min(LONGEST, Math.max(0.001, real));
    clock += dt;
    heard = cast.drawn() ? mouth(Math.min(LONGEST_SPOKEN, Math.max(0, real))) : SILENT;
    render(dt, true);
    slow = real * 1000 > SLOW && real < 0.2 ? slow + 1 : Math.max(0, slow - 2);
    if (slow > 45) {
      slow = 0;
      world.ease();
    }
  }

  const visible = () => !disposed && !lost && !covered && layout.kind !== 'off' && !document.hidden;

  function sync() {
    if (disposed) return;
    const should = visible() && cast.busy();
    if (should === running) return;
    running = should;
    last = 0;
    renderer.setAnimationLoop(should ? frame : null);
    if (!should && !lost && !cast.busy()) {
      renderer.setRenderTarget(null);
      renderer.clear();
    }
  }

  function fit() {
    if (layout.kind === 'off') return false;
    const { width, height } = layout;
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MOST_PIXELS / (width * height)));
    const next = `${width} ${height} ${ratio}`;
    if (next === size) return false;
    size = next;
    renderer.setDrawingBufferSize(width, height, ratio);
    return true;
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
      cast.want(id);
      sync();
    },
    prepare(id) {
      if (!disposed) cast.prepare(id);
    },
    setLayout(next) {
      if (disposed) return;
      const before = layout;
      layout = { ...next };
      const resized = layout.kind !== 'off' && (fit() || before.kind === 'off');
      const moved = before.kind !== layout.kind && layout.kind !== 'off';
      if (layout.kind !== 'off') project(0);
      if (moved) cast.relocate();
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
    },
    act(act) {
      cast.play(act);
    },
    look(x, y) {
      cameraRig.look(x, y);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.setAnimationLoop(null);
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
