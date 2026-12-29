import * as THREE from 'three';
import type { MascotId, MascotMood } from '../../index';
import type { PlaceLight } from '../character/materials';

export const LIGHT = {
  claude: { lit: '#fff0e2', shade: '#e6c2c6', rim: '#ffb27a', rimK: 0.8, veil: '#ffe0b8' },
  astra: { lit: '#ebe4fb', shade: '#c3b6ea', rim: '#b9b4ff', rimK: 0.65, veil: '#e2d6ff' },
  whale: { lit: '#ecf5f8', shade: '#b8d2e6', rim: '#aeeaf2', rimK: 0.7, veil: '#d6f6fb' },
} satisfies Record<MascotId, { lit: string; shade: string; rim: string; rimK: number; veil: string }>;

export interface Mood {
  pace: number;
  drift: number;
  gather?: number;
  work?: number;
  hold?: number;
  cool?: number;
}

export const MOODS = {
  idle: { pace: 0.7, drift: 0.6 },
  thinking: { pace: 0.8, drift: 0.55, gather: 1 },
  working: { pace: 1, drift: 1.6, work: 1 },
  asking: { pace: 0.12, drift: 0.07, hold: 1 },
  permission: { pace: 0.12, drift: 0.07, hold: 1 },
  error: { pace: 0.35, drift: 0.2, cool: 1 },
  answering: { pace: 0.9, drift: 0.8 },
  done: { pace: 0.7, drift: 0.6 },
} satisfies Record<MascotMood, Mood>;

export function lightPlace(place: PlaceLight, id: MascotId, stage: boolean, k = 1, from: MascotId | null = null) {
  const mixIn = (target: { value: THREE.Color }, key: 'lit' | 'shade' | 'rim', scale = 1) => {
    const to = new THREE.Color(LIGHT[id][key]);
    if (!stage && key !== 'rim') to.lerp(new THREE.Color(1, 1, 1), 0.7);
    to.multiplyScalar(scale);
    if (from && k < 1) to.lerp(new THREE.Color(LIGHT[from][key]).multiplyScalar(scale), 1 - k);
    target.value.copy(to);
  };
  mixIn(place.lit, 'lit');
  mixIn(place.shade, 'shade');
  mixIn(place.rim, 'rim', LIGHT[id].rimK * (stage ? 1 : 0.8));
  place.rimFrom.value.set(stage ? 0.75 : 0.8, 0.4, stage ? -0.1 : 0);
}
