import * as THREE from 'three';
import type { MascotAct, MascotId, MascotLayout, MascotStatus } from '../../index';
import type { Look, Visemes } from '../actor/acts';
import { createActor, type Actor, type Motion } from '../actor/actor';
import { assembleMascot } from '../character/assemble';
import type { PlaceLight } from '../character/materials';
import { createStock } from '../baked/load';
import { LIGHT, lightPlace } from '../world/moods';
import type { createWorld } from '../world/world';
import type { Size } from './buffer';
import type { Shot } from './camera';
import { createGlow, createLine } from './effects';

const SWAP = 1.45;
const LEAVE = 0.7;
const QUIET = 0.3;
const FULL_REACH = 1.7;
const STRONGEST: Motion[] = ['settling', 'lively', 'calm', 'resting'];
const ease = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

interface Parts {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  place: PlaceLight;
  world: ReturnType<typeof createWorld>;
  moves: () => boolean;
  layout: () => MascotLayout;
  shot: () => Shot;
  onStatus: (status: MascotStatus) => void;
  onChange: () => void;
}

export function createCast({ renderer, camera, place, world, moves, layout, shot, onStatus, onChange }: Parts) {
  const scene = new THREE.Scene();
  const line = createLine();
  const glow = createGlow();
  scene.add(world.backdrop, line.mesh, glow.mesh);
  const stock = createStock();
  const targets = {
    reader: new THREE.Vector3(),
    board: new THREE.Vector3(),
    list: new THREE.Vector3(),
    book: new THREE.Vector3(),
    up: new THREE.Vector3(),
    down: new THREE.Vector3(),
  } satisfies Record<Look, THREE.Vector3>;

  let wanted: MascotId | null = null;
  let actor: Actor | null = null;
  let leaving: { actor: Actor | null; height: number } | null = null;
  let change: ((dt: number) => void) | null = null;
  let finish: (() => void) | null = null;
  let act: MascotAct = 'wait';
  let spin = 0;
  let asked = 0;
  let changing = false;
  let failed = false;
  let compiled = false;
  let disposed = false;
  let reported: MascotStatus | null = null;

  const current = () => actor?.mascot.id ?? null;
  const stageLayout = () => layout().kind === 'stage';

  function report(status: MascotStatus) {
    if (disposed) return;
    if (status.state === 'empty' && reported?.state === 'empty') return;
    reported = status;
    onStatus(status);
  }

  function hideGlow() {
    glow.mesh.visible = false;
    glow.uniforms.uK.value = 0;
  }

  function reportSettled() {
    const id = current();
    if (id === null) report({ state: 'empty' });
    else if (reported?.state !== 'shown' || reported.id !== id) report({ state: 'shown', id, ms: performance.now() - asked });
  }

  function run(total: number, step: (k: number, dt: number) => void): Promise<void> {
    let t = 0;
    return new Promise((resolve) => {
      finish = resolve;
      change = (dt) => {
        t += dt;
        const k = Math.min(1, t / total);
        step(k, dt);
        if (k < 1) return;
        change = null;
        finish = null;
        spin = 0;
        line.mesh.visible = false;
        hideGlow();
        leaving?.actor?.dispose();
        leaving = null;
        resolve();
      };
    });
  }

  function exchange(next: Actor) {
    const quiet = !moves();
    const old = actor;
    const oldId = current();
    const id = next.mascot.id;
    world.show(id);
    leaving = { actor: old, height: quiet ? 3 : -0.4 };
    actor = next;
    scene.add(next.root);
    next.play(act);
    next.jump(old?.root.position.x ?? shot().x);
    line.uniforms.uColour.value.set(LIGHT[id].veil);
    line.mesh.visible = !quiet;
    onChange();
    return run(quiet ? QUIET : SWAP, (k, dt) => {
      spin = quiet ? 0 : ease(k) * Math.PI * 2;
      const climb = ease((k - 0.12) / 0.8);
      if (!quiet && leaving) leaving.height = 0.55 + climb * 1.55;
      const p = shot();
      world.rise(quiet ? k : climb, (p.ay - layout().height) / p.scale, p.ay / p.scale);
      line.uniforms.uK.value = Math.min(1, k * 9) * (1 - ease((k - 0.88) / 0.12));
      glow.uniforms.uK.value = Math.max(0, glow.uniforms.uK.value - dt * 1.6);
      lightPlace(place, id, stageLayout(), ease(k), oldId);
    });
  }

  async function leave() {
    const old = actor;
    if (!old) return;
    const quiet = !moves();
    leaving = { actor: old, height: quiet ? 3 : 0 };
    actor = null;
    line.uniforms.uColour.value.set(LIGHT[old.mascot.id].veil);
    line.mesh.visible = !quiet;
    await run(quiet ? QUIET : LEAVE, (k) => {
      if (!quiet && leaving) leaving.height = ease(k) * 2.1;
      line.uniforms.uK.value = Math.min(1, k * 9) * (1 - ease((k - 0.85) / 0.15));
      world.fade(1 - ease(k));
    });
    world.clear();
    onChange();
  }

  function fail(error: Error) {
    failed = true;
    hideGlow();
    actor?.dispose();
    actor = null;
    world.clear();
    report({ state: 'failed', error });
    onChange();
  }

  async function arrive(id: MascotId) {
    const first = !actor;
    if (first) {
      glow.mesh.visible = true;
      glow.uniforms.uK.value = 1;
      glow.uniforms.uColour.value.set(LIGHT[id].veil);
      lightPlace(place, id, stageLayout());
      world.show(id);
      onChange();
    }
    report({ state: 'loading', id });
    let mascot = null;
    try {
      mascot = await assembleMascot(id, await stock.take(id), { renderer, camera, place });
    } catch (error) {
      if (!disposed && wanted === id) {
        fail(error instanceof Error ? error : new Error(String(error)));
        return;
      }
    }
    if (!mascot || disposed || wanted !== id) {
      mascot?.dispose();
      if (first && !disposed) {
        hideGlow();
        world.clear();
        onChange();
      }
      return;
    }
    report({ state: 'shown', id, ms: performance.now() - asked });
    await exchange(createActor(mascot, place));
  }

  async function follow() {
    if (changing || failed || disposed || layout().kind === 'off' || wanted === current()) return;
    changing = true;
    try {
      while (!disposed && !failed && wanted !== current()) {
        if (wanted === null) await leave();
        else await arrive(wanted);
      }
      if (!failed) {
        reportSettled();
        if (actor && !disposed) warm();
      }
    } catch (error) {
      if (!disposed) fail(error instanceof Error ? error : new Error(String(error)));
    } finally {
      changing = false;
    }
  }

  function warm() {
    if (compiled) return;
    compiled = true;
    void world.ready(renderer).catch(() => {
      compiled = false;
    });
  }

  function relight() {
    const id = current();
    if (id) lightPlace(place, id, stageLayout());
  }

  return {
    scene,
    drawn: () => actor !== null || leaving !== null,
    changing: () => change !== null,
    swapping: () => changing,
    busy: () => actor !== null || leaving !== null || glow.mesh.visible,
    at: () => actor?.root.position.x ?? null,
    want(id: MascotId | null) {
      if (id === wanted && !failed && asked > 0) return;
      wanted = id;
      failed = false;
      asked = performance.now();
      if (id === null && !actor) {
        hideGlow();
        world.clear();
        report({ state: 'empty' });
        onChange();
        return;
      }
      void follow();
    },
    prepare(id: MascotId) {
      if (id !== current() && id !== wanted) void stock.prepare(id).catch(() => undefined);
    },
    follow() {
      void follow();
    },
    relocate() {
      if (!actor) return;
      actor.jump(shot().x);
      actor.settle();
      relight();
    },
    play(name: MascotAct) {
      act = name;
      actor?.play(name);
    },
    report() {
      if (failed && reported) {
        onStatus(reported);
        return;
      }
      reported = null;
      if (changing && wanted !== null && wanted !== current()) {
        report({ state: 'loading', id: wanted });
        return;
      }
      asked = performance.now();
      reportSettled();
    },
    advance(dt: number): boolean {
      const running = change;
      running?.(dt);
      return running !== null;
    },
    animate(dt: number, clock: number, mouth: Visemes, talking: boolean): Motion {
      const p = shot();
      const { kind, board, width, height } = layout();
      const reach = Math.min(1, width / p.scale / FULL_REACH);
      const still = moves() ? clock : 0;
      line.uniforms.uTime.value = still;
      glow.uniforms.uTime.value = still;
      line.uniforms.uReach.value = reach;
      glow.mesh.scale.setScalar(kind === 'bust' ? reach : 1);
      glow.mesh.position.set(p.x, kind === 'bust' ? p.eye + (p.ay - height * 0.55) / p.scale : 0.95, 0);
      if (!actor && !leaving?.actor) return moves() ? 'calm' : 'resting';
      const at = (actor ?? leaving?.actor)?.root.position.x ?? p.x;
      targets.reader.copy(camera.position);
      if (board) targets.board.set((board.x - p.ax) / p.scale, p.eye + (p.ay - board.y) / p.scale, 0.75);
      else targets.board.set(at + 0.9, 1.35, 0.75);
      targets.list.set(at - 0.95, 1.0, 0.95);
      targets.book.set(at + 0.02, 1.04, 0.36);
      targets.up.set(at - 0.62, 1.86, 1.1);
      targets.down.set(at, 0.9, 0.8);
      const frame = { x: p.x, spin, targets, mouth, talking, moves: moves(), near: kind !== 'stage', bust: kind === 'bust' };
      const motions = [actor?.update(dt, frame), leaving?.actor?.update(dt, frame)];
      return STRONGEST.find((motion) => motions.includes(motion)) ?? 'resting';
    },
    draw(held: Size) {
      if (!leaving) {
        renderer.render(scene, camera);
        return;
      }
      const p = shot();
      const { height } = layout();
      const anchor = actor ?? leaving.actor;
      line.mesh.position.set(anchor?.root.position.x ?? p.x, leaving.height, 0);
      const y = Math.min(height, Math.max(0, height - (p.ay + (p.eye - leaving.height) * p.scale)));
      const split = Math.round((y / height) * held.height);
      const unit = renderer.getPixelRatio();
      const show = (incoming: boolean) => {
        if (actor) actor.root.visible = incoming;
        if (leaving?.actor) leaving.actor.root.visible = !incoming;
      };
      renderer.setScissorTest(true);
      show(true);
      renderer.setScissor(0, 0, held.width / unit, split / unit);
      if (split > 0) renderer.render(scene, camera);
      show(false);
      renderer.setScissor(0, split / unit, held.width / unit, (held.height - split) / unit);
      if (split < held.height) renderer.render(scene, camera);
      if (actor) actor.root.visible = true;
      renderer.setScissorTest(false);
    },
    dispose() {
      disposed = true;
      finish?.();
      change = null;
      finish = null;
      stock.dispose();
      actor?.dispose();
      leaving?.actor?.dispose();
      actor = null;
      leaving = null;
      line.dispose();
      glow.dispose();
    },
  };
}
