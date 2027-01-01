import * as THREE from 'three';
import type { MascotAct } from '../../index';
import type { Mascot } from '../character/assemble';
import type { PlaceLight } from '../character/materials';
import { ACTS, AIR, NEAR_ACTS, type Act, type Look, type Visemes } from './acts';
import { createArm, type Guide } from './arms';
import { createFace } from './face';
import { HOLDS, type Hold, type HoldName } from './holds';
import { createNotebook } from './notebook';
import { smooth } from './springs';

const { sin, min, max, PI } = Math;
const clamp = (v: number, a: number, b: number) => min(b, max(a, v));
const NEAR_FACE: HoldName[] = ['chin', 'cheek', 'wave'];
const ENERGETIC: MascotAct[] = ['hello', 'happy'];
const GESTURE = 1.6;
const TURNING = 0.12;
const HELD_SINCE = 2;
const ARRIVED = 0.02;
const PEN_UP = 0.1;
const SETTLE = 0.6;
const SETTLE_STEP = 0.05;
const HELD = { left: 'book', right: 'pen' } as const;
const SIDES = [['left', 1, 0], ['right', -1, 1.9]] as const;

export type Motion = 'settling' | 'lively' | 'calm' | 'resting';

export interface Scene {
  x: number;
  spin: number;
  targets: Record<Exclude<Look, 'book'>, THREE.Vector3>;
  mouth: Visemes;
  talking: boolean;
  moves: boolean;
  near: boolean;
  bust: boolean;
}

export function createActor(mascot: Mascot, place: PlaceLight) {
  const { character, physics, id } = mascot;
  const { bones, root, rest } = character;
  const set = (name: string, x: number, y: number, z: number) => bones[name].rotation.set(x, y, z);
  const arms = { left: createArm(character, 'left'), right: createArm(character, 'right') };
  const book = createNotebook(id, place, bones.leftHand, bones.rightHand);
  const air = AIR[id];
  const poses = { ...HOLDS, book: { ...HOLDS.book, pole: air.elbow } } satisfies Record<HoldName, Hold>;
  const face = createFace(character);

  const s = {
    place: smooth(3.4),
    turn: smooth(3.6),
    leanX: smooth(4),
    leanY: smooth(4),
    leanZ: smooth(4),
    yaw: smooth(7.5),
    pitch: smooth(7.5),
    roll: smooth(5),
    eyeX: smooth(26),
    eyeY: smooth(26),
    weight: smooth(1.6),
    bounce: smooth(9),
    talk: smooth(5),
  };

  let time = 3;
  let act: MascotAct = 'wait';
  let since = 0;
  let weightTo = 1;
  let weightAt = 5;
  let glance = [0, 0];
  let glanceAt = 1;
  let lookNow: Look = 'reader';
  let away = 0;
  let awayAt = 4;
  let first = true;
  let held = '';
  let settling = 0;
  const drift = { left: new THREE.Vector3(), right: new THREE.Vector3() };
  const from = new THREE.Vector3();
  const aimed = new THREE.Vector3();
  const offset = new THREE.Vector3();

  const posed = ({ x, targets, near, bust }: Scene) => {
    const { board, reader } = targets;
    return [act, x, near, bust, board.x, board.y, reader.y, reader.z].map((v) => typeof v === 'number' ? v.toFixed(3) : v).join(' ');
  };

  return {
    mascot,
    root,
    play(name: MascotAct) {
      if (name === act) return;
      act = name;
      since = 0;
      face.coverChange();
    },
    jump(x: number) {
      s.place.set(x);
      s.turn.set(0);
    },
    settle(hidden = false) {
      first = true;
      if (hidden) for (const arm of Object.values(arms)) arm.snap();
    },
    update(dt: number, scene: Scene): Motion {
      const still = !scene.moves;
      const a: Act = (scene.near && NEAR_ACTS.get(act)) || ACTS[act];
      if (still) {
        const pose = posed(scene);
        since = HELD_SINCE;
        if (pose === held && !first) {
          const changed = face.update(dt, { act, since, pose: a, look: lookNow, mouth: scene.mouth });
          if (settling <= 0) return changed ? 'lively' : 'resting';
          physics.step(SETTLE_STEP);
          settling -= SETTLE_STEP;
          return settling > 0 ? 'settling' : 'lively';
        }
        held = pose;
        first = true;
        settling = SETTLE;
        for (const arm of Object.values(arms)) arm.snap();
      } else {
        held = '';
        time += dt;
        since += dt;
      }
      const follow = (spring: ReturnType<typeof smooth>, target: number, w?: number) => still ? spring.set(target) : spring.to(target, dt, w);

      if (time > weightAt) {
        weightTo = -weightTo;
        weightAt = time + 5 + Math.random() * 5;
      }
      const weight = follow(s.weight, weightTo);
      const breath = sin(time * 1.65);
      const breathLate = sin(time * 1.65 - 0.5);
      const x = follow(s.place, scene.x);
      const moving = clamp((scene.x - x) * 6, -1, 1);
      const turn = follow(s.turn, (a.turn ?? 0) + moving * 0.3);
      const spin = scene.spin;
      const bounceTo = act === 'happy' && since < 0.62 ? 0.024 * Math.abs(sin((since / 0.62) * PI * 2)) : 0;
      const bounce = follow(s.bounce, bounceTo, 26);

      for (const name of character.humanoidNames) {
        const bone = bones[name];
        const home = rest.get(bone);
        if (home) bone.position.copy(home);
      }
      root.position.set(x, 0, 0);
      root.rotation.set(0, turn * 0.6 + spin, 0);
      bones.hips.position.x += weight * 0.011;
      bones.hips.position.y += bounce - 0.004 * Math.abs(moving) * Math.abs(sin(time * 7));
      set('hips', 0, turn * 0.12, weight * 0.018);
      set('leftUpperLeg', 0, 0, -weight * 0.03);
      set('rightUpperLeg', 0, 0, -weight * 0.03);

      const lean = a.lean ?? [0, 0, 0];
      const lx = follow(s.leanX, lean[0]);
      const ly = follow(s.leanY, lean[1]);
      const lz = follow(s.leanZ, lean[2]);
      const slow = sin(time * 0.43) * 0.012;
      set('spine', lx * 0.5 + 0.004 * breath, turn * 0.12 + ly * 0.4, -weight * 0.022 + lz * 0.5 + slow);
      set('chest', lx * 0.3 - 0.008 * breath, turn * 0.1 + ly * 0.35, -weight * 0.008 + lz * 0.3);
      set('upperChest', lx * 0.2 - 0.008 * breath, turn * 0.06 + ly * 0.25, lz * 0.2);
      set('leftShoulder', 0, 0, 0.014 * breathLate);
      set('rightShoulder', 0, 0, -0.014 * breathLate);

      root.updateMatrixWorld(true);
      let look: Look = a.look ?? 'reader';
      if (look === 'board') look = since < 1.15 || (since % 7.5 > 5.6 && since % 7.5 < 6.7) ? 'board' : 'reader';
      if (look === 'book' && scene.bust) look = 'list';
      if (look === 'book') look = since % 6.4 > 4.7 && since % 6.4 < 5.9 ? 'list' : 'book';
      if (look === 'up') look = since > 4.2 && since % 6 > 4.8 ? 'reader' : 'up';
      if (look === 'reader' && act !== 'hello' && time > awayAt) {
        away = time + 0.7 + Math.random() * 0.5;
        awayAt = time + 6 + Math.random() * 6;
      }
      if (look === 'book' && !book.holding.left && !still) look = 'reader';
      lookNow = look;
      const open = Boolean(a.book) && !scene.bust;
      const talk = follow(s.talk, scene.talking ? 1 : 0);
      const omega = (a.book && !open ? null : a.pace) ?? 8;
      const holds: { left: HoldName; right: HoldName } = scene.bust
        ? { left: 'foldedOver', right: NEAR_FACE.includes(a.right) ? a.right : 'foldedUnder' }
        : a;
      book.carry(dt, open, { left: arms.left.ready(HOLDS.book, ARRIVED), right: arms.right.ready(HOLDS.pen, Infinity) }, still);
      const parting = !open && book.holding.left;
      let handing = false;
      for (const [side, sign, phase] of SIDES) {
        const name = parting ? HELD[side] : holds[side];
        const fingers = book.holding[side] ? HELD[side] : name;
        const d = drift[side].set(0, breathLate * 0.0035, 0);
        if (name === 'down') d.add(offset.set(air.down[0] * sign, air.down[1], air.down[2]));
        if (name === 'foldedOver' || name === 'foldedUnder' || name === 'across') d.add(offset.set(0, air.fold[1], air.fold[2]));
        if (name === 'book' || name === 'pen') d.z += air.book;
        if (parting && side === 'right') d.y += PEN_UP;
        if (name === 'talkLow' || name === 'talkHigh' || name === 'present') {
          const k = talk * (name === 'present' ? 0.35 : 1);
          d.x += sign * k * 0.022 * sin(time * 2.1 + phase);
          d.y += k * 0.022 * sin(time * 2.9 + phase * 1.3);
          d.z += k * 0.018 * sin(time * 1.7 + phase);
        }
        if (name === 'wave') d.x += sign * 0.045 * sin(time * 8.5);
        let guide: Guide | undefined;
        if (side === 'right') guide = book.write(dt, open, look === 'book', still);
        handing = arms[side].update(poses[name], poses[fingers], d, omega, dt, guide) || handing;
      }
      if (act === 'hello') bones.rightHand.rotation.z += 0.22 * sin(time * 8.5 - 0.5);

      const target = look === 'book' ? book.gaze(aimed) : scene.targets[look];
      bones.head.getWorldPosition(from);
      from.y += 0.075;
      const heading = turn * 0.9 + lean[1];
      const dx = target.x - from.x, dy = target.y - from.y, dz = target.z - from.z;
      let yaw = Math.atan2(dx, dz) - heading - spin;
      yaw = Math.atan2(sin(yaw), Math.cos(yaw));
      let pitch = -Math.atan2(dy, Math.hypot(dx, dz));
      yaw = clamp(yaw, -0.46, 0.5);
      pitch = clamp(pitch, -0.26, 0.4);
      if (time > glanceAt) {
        glance = [(Math.random() - 0.5) * 0.02, (Math.random() - 0.5) * 0.012];
        glanceAt = time + 0.8 + Math.random() * 2.2;
      }
      const drifting = look === 'reader' && time < away ? 1 : 0;
      const yawNow = follow(s.yaw, yaw * 0.9 + drifting * 0.07 + 0.02 * sin(time * 0.61));
      const pitchNow = follow(s.pitch, pitch * 0.85 + drifting * 0.03 + 0.012 * sin(time * 0.83));
      const rollNow = follow(s.roll, (a.tilt?.[1] ?? 0) + 0.018 * sin(time * 0.52) - weight * 0.012);
      const down = a.tilt?.[0] ?? 0;
      set('neck', (pitchNow + down) * 0.35, yawNow * 0.35, rollNow * 0.4);
      set('head', (pitchNow + down) * 0.65, yawNow * 0.65, rollNow * 0.6);
      const ex = follow(s.eyeX, clamp((yaw + drifting * 0.35 - yawNow) * 0.22 + glance[0], -0.06, 0.06));
      const ey = follow(s.eyeY, clamp((pitch - pitchNow) * (pitch > 0.25 ? 0.7 : 0.16) + glance[1], -0.03, 0.062));
      set('leftEye', ey, ex, 0);
      set('rightEye', ey, ex, 0);

      root.updateMatrixWorld(true);

      if (first) {
        physics.reset();
        first = false;
      }
      physics.step(dt);

      face.update(dt, { act, since, pose: a, look, mouth: scene.mouth });
      if (still) return 'settling';
      const walking = Math.abs(scene.x - x) > 0.003 || spin !== 0;
      const turning = Math.abs(yaw * 0.9 + drifting * 0.07 - yawNow) > TURNING;
      const busy = handing || book.moving;
      return walking || turning || busy || since < GESTURE || ENERGETIC.includes(act) ? 'lively' : 'calm';
    },
    dispose() {
      book.dispose();
      mascot.dispose();
    },
  };
}

export type Actor = ReturnType<typeof createActor>;
