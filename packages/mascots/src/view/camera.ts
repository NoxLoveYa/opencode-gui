import type * as THREE from 'three';
import type { MascotLayout } from '../../index';

const CROWN = 1.63;
const EYE = 1.25;

export interface Shot {
  x: number;
  ax: number;
  ay: number;
  eye: number;
  d: number;
  scale: number;
  ox: number;
  oy: number;
}

export function createCameraRig(camera: THREE.PerspectiveCamera) {
  const pointer = { x: 0, y: 0, nowX: 0, nowY: 0 };
  return {
    look(x: number, y: number) {
      pointer.x = x;
      pointer.y = y;
    },
    project(layout: MascotLayout, dt: number, clock: number, moves: boolean): Shot {
      const { kind, width: w, height: h, scale } = layout;
      const follow = 1 - Math.exp(-dt * 2.2);
      pointer.nowX += (pointer.x - pointer.nowX) * follow;
      pointer.nowY += (pointer.y - pointer.nowY) * follow;
      const stage = kind === 'stage';
      const eye = stage ? EYE : 1.36;
      const focal = scale * (stage ? 2.55 : 3.1);
      const ax = w / 2;
      const ay = layout.crown + (CROWN - eye) * scale;
      const d = focal / scale;
      const still = moves ? 1 : 0;
      const wide = stage ? 1 : 0.4;
      const ox = still * wide * (pointer.nowX * 0.075 + 0.012 * Math.sin(clock * 0.23));
      const oy = still * wide * (-pointer.nowY * 0.03 + 0.006 * Math.sin(clock * 0.31));
      camera.position.set(ox, eye + oy, d);
      const px = ax - ox * scale;
      const py = ay + oy * scale;
      const n = 0.1;
      const far = 40;
      camera.projectionMatrix.makePerspective((-px * n) / focal, ((w - px) * n) / focal, (py * n) / focal, (-(h - py) * n) / focal, n, far);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      return { x: (layout.x - ax) / scale, ax, ay, eye, d, scale, ox, oy };
    },
  };
}
