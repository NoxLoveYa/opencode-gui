import * as THREE from 'three';
import type { Character } from '../character/character';
import { RELAXED, type Hold } from './holds';

const UPPER = 0.225;
const FORE = 0.22;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const mirror = ([x, y, z]: [number, number, number], s: number) => V(x * s, y, z);

const basis = (x: THREE.Vector3, y: THREE.Vector3, target: THREE.Quaternion) => {
  const z = V(0, 0, 0).crossVectors(x, y).normalize();
  const flat = V(0, 0, 0).crossVectors(z, x);
  return target.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, flat, z));
};

const turnAbout = (axis: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3) => {
  const a = from.clone().addScaledVector(axis, -from.dot(axis)).normalize();
  const b = to.clone().addScaledVector(axis, -to.dot(axis));
  if (b.lengthSq() < 1e-6) return 0;
  b.normalize();
  return Math.atan2(V(0, 0, 0).crossVectors(a, b).dot(axis), Math.max(-1, Math.min(1, a.dot(b))));
};

const FINGERS = { Index: [0.2, 0.3, 0.18], Middle: [0.28, 0.38, 0.24], Ring: [0.3, 0.4, 0.25], Little: [0.32, 0.42, 0.27] };
const JOINTS = ['Proximal', 'Intermediate', 'Distal'];
const AIMS = ['pole', 'palm', 'reach'] as const;
const AXES = ['x', 'y', 'z'] as const;

function spring(value: THREE.Vector3, rate: THREE.Vector3, target: THREE.Vector3, omega: number, dt: number) {
  for (const k of AXES) {
    const pull = (target[k] - value[k]) * omega * omega - 2 * omega * rate[k];
    rate[k] += pull * dt;
    value[k] += rate[k] * dt;
  }
}

const aim = () => ({ wrist: V(0, 0, 0), pole: V(0, 0, 0), palm: V(0, 0, 0), reach: V(0, 0, 0) });

export function createArm(character: Character, side: 'left' | 'right') {
  const s = side === 'left' ? 1 : -1;
  const bone = (name: string) => character.bones[side + name];
  const shoulder = V(0.135 * s, 1.243, 0.02);
  const along = V(s, 0, 0);
  const hinge = V(0, -s, 0);
  const rest = basis(along, hinge, new THREE.Quaternion()).invert();
  const now = aim();
  const speed = aim();
  const goal = aim();
  const curl = [...RELAXED];
  let held = false;
  let twistNow = 0;

  return {
    snap() {
      held = false;
      for (const rate of Object.values(speed)) rate.set(0, 0, 0);
    },
    update(hold: Hold, drift: THREE.Vector3, omega: number, dt: number) {
      goal.wrist.copy(mirror(hold.wrist, s)).add(drift);
      for (const k of AIMS) goal[k].copy(mirror(hold[k], s)).normalize();
      if (!held) {
        held = true;
        now.wrist.copy(goal.wrist);
        for (const k of AIMS) now[k].copy(goal[k]);
        curl.splice(0, curl.length, ...hold.curl);
        twistNow = NaN;
      }
      const steps = Math.max(1, Math.ceil(dt * 120));
      for (let i = 0; i < steps; i++) {
        spring(now.wrist, speed.wrist, goal.wrist, omega, dt / steps);
        spring(now.pole, speed.pole, goal.pole, omega * 1.15, dt / steps);
        spring(now.palm, speed.palm, goal.palm, omega * 0.9, dt / steps);
        spring(now.reach, speed.reach, goal.reach, omega * 0.85, dt / steps);
      }
      for (let f = 0; f < 5; f++) curl[f] += (hold.curl[f] - curl[f]) * (1 - Math.exp(-dt * omega * 0.8));

      const d = now.wrist.clone().sub(shoulder);
      const length = Math.min(d.length(), UPPER + FORE - 0.004);
      d.normalize();
      const bend = Math.acos(Math.max(-1, Math.min(1, (UPPER * UPPER + length * length - FORE * FORE) / (2 * UPPER * length))));
      const out = now.pole.clone().addScaledVector(d, -now.pole.dot(d)).normalize();
      const upper = d.clone().multiplyScalar(Math.cos(bend)).addScaledVector(out, Math.sin(bend));
      const elbow = upper.clone().multiplyScalar(UPPER);
      const fore = d.clone().multiplyScalar(length).sub(elbow).normalize();
      const axis = V(0, 0, 0).crossVectors(upper, fore).normalize();

      const qUpper = basis(upper, axis, new THREE.Quaternion()).multiply(rest);
      const plain = basis(fore, axis, new THREE.Quaternion()).multiply(rest);
      const palmPlain = V(0, -1, 0).applyQuaternion(plain);
      let twist = turnAbout(fore, palmPlain, now.palm);
      if (Number.isNaN(twistNow)) twistNow = twist;
      while (twist - twistNow > Math.PI) twist -= Math.PI * 2;
      while (twist - twistNow < -Math.PI) twist += Math.PI * 2;
      twistNow = twist;
      const qFore = new THREE.Quaternion().setFromAxisAngle(fore, twist * 0.72).multiply(plain);
      const qTwisted = new THREE.Quaternion().setFromAxisAngle(fore, twist).multiply(plain);
      const reach = now.reach.clone().normalize();
      const angle = fore.angleTo(reach);
      const bendHand = V(0, 0, 0).crossVectors(fore, reach);
      const qHand = bendHand.lengthSq() > 1e-6
        ? new THREE.Quaternion().setFromAxisAngle(bendHand.normalize(), Math.min(0.75, angle)).multiply(qTwisted)
        : qTwisted;

      bone('UpperArm').quaternion.copy(qUpper);
      bone('LowerArm').quaternion.copy(qUpper).invert().multiply(qFore);
      bone('Hand').quaternion.copy(qFore).invert().multiply(qHand);

      Object.entries(FINGERS).forEach(([finger, joints], f) => {
        JOINTS.forEach((joint, i) => bone(`${finger}${joint}`).rotation.set(0, 0, -s * joints[i] * curl[f + 1]));
      });
      const spreadBy = Math.max(0, 1 - curl[2]) * 0.09;
      bone('IndexProximal').rotation.y = -s * spreadBy;
      bone('RingProximal').rotation.y = s * spreadBy * 0.6;
      bone('LittleProximal').rotation.y = s * spreadBy * 1.5;
      bone('ThumbProximal').rotation.set(0, -s * 0.12 * curl[0], s * 0.14 * curl[0]);
      bone('ThumbDistal').rotation.set(0, -s * 0.16 * curl[0], s * 0.1 * curl[0]);
    },
  };
}
