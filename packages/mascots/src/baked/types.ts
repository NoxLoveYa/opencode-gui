import type { MascotId } from '../../index';

export type Vec3 = [number, number, number];
export type Json = number | string | boolean | null | Json[] | { [key: string]: Json };

export interface BakedMaterial {
  lit: string;
  shade: string;
  outline: string;
  gradient?: { y: number; color: string }[];
  turn?: number;
  soft?: number;
}

export type BakedMaterials = { [name: string]: BakedMaterial };

export interface BakedBone {
  name: string;
  parent: string | null;
  position: Vec3;
}

export interface BakedChain {
  name: string;
  group: string;
  parent: string;
  bones: string[];
  points: Vec3[];
}

export interface BakedRig {
  bones: BakedBone[];
  humanoidNames: string[];
  chains: BakedChain[];
  colliders: { name: string; group: string; bone: string; a: Vec3; b: Vec3; r: number }[];
  floor: { y: number; group: string };
  layers: Json;
  apart: Json;
  abreast: Json;
  behind: Json;
  finger: number;
  physics: { [group: string]: { [setting: string]: Json } };
  skirtLevels: { y: number; rx: number; rz: number; cz: number }[];
}

type SliceType = 'f64' | 'f32' | 'u32' | 'u16' | 'i16' | 'u8' | 'i8';

export interface Slice<T extends SliceType = SliceType> {
  type: T;
  at: number;
  length: number;
  delta?: number;
}

export interface FieldRef {
  origin: Vec3;
  size: Vec3;
  centre: Vec3;
  radius: number;
  step: number;
  value: Slice<'i8'>;
}

export interface SkinRef {
  counts: Slice<'u8'>;
  bones: Slice<'u16'>;
  weights: Slice<'f64'>;
}

export interface BakedHeader {
  format: number;
  id: MascotId;
  terms: { copyright: string; references: string[] };
  rig: BakedRig;
  materials: BakedMaterials;
  blinks: { [face: string]: number };
  maps: { data: Slice<'u8'>; anisotropy: number }[];
  parts: {
    name: string;
    material: string;
    doubleSide: boolean;
    lined: boolean;
    outline: number;
    map: number;
    index: Slice<'u16' | 'u32'>;
    position: { data: Slice<'u16'>; min: number[]; scale: number[] };
    normal: Slice<'i16'>;
    uv: Slice<'u16' | 'f32'>;
    skinIndex: Slice<'u8' | 'u16'>;
    skinWeight: Slice<'u16'>;
    morphs: { name: string; data: Slice<'i16'>; scale: number }[];
  }[];
  solids: {
    boneOf: string[];
    bones: { bone: string; group: string; field: FieldRef; points?: Slice<'f64'>; on?: string[] }[];
    segments: { chain: number; segment: number; group: string; field: FieldRef; points: Slice<'f64'>; skin: SkinRef }[];
    sheets: { chain: number; segment: number; group: string; points: Slice<'f64'>; skin: SkinRef }[];
  };
}

export interface BakedPart {
  name: string;
  material: string;
  doubleSide: boolean;
  lined: boolean;
  outline: number;
  map: number;
  index: Uint16Array | Uint32Array;
  position: Float32Array;
  normal: Int16Array;
  uv: Uint16Array | Float32Array;
  skinIndex: Uint8Array | Uint16Array;
  skinWeight: Uint16Array;
  morphs: { name: string; deltas: Float32Array }[];
}

export interface BakedField {
  origin: Vec3;
  size: Vec3;
  centre: Vec3;
  radius: number;
  step: number;
  value: Int8Array;
}

export interface BakedSolids {
  boneOf: string[];
  bones: { bone: string; group: string; field: BakedField; points?: Float64Array; on?: string[] }[];
  segments: { chain: number; segment: number; group: string; field: BakedField; points: Float64Array; skin: [number, number][][] }[];
  sheets: { chain: number; segment: number; group: string; points: Float64Array; skin: [number, number][][] }[];
}

export interface BakedMascot {
  id: MascotId;
  rig: BakedRig;
  materials: BakedMaterials;
  blinks: { [face: string]: number };
  maps: { anisotropy: number; webp: Uint8Array }[];
  parts: BakedPart[];
  solids: BakedSolids;
}
