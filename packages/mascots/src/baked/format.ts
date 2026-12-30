import type { MascotId } from '../../index';
import type {
  BakedHeader,
  BakedMascot,
  BakedPart,
  BakedSolids,
  FieldRef,
  SkinRef,
  Slice,
} from './types';

export const FORMAT_VERSION = 2;
export const MAGIC = 'OCM1';
export const FIELD_LEVELS = 127;

const CONSTRUCTORS = {
  f64: Float64Array,
  f32: Float32Array,
  u32: Uint32Array,
  u16: Uint16Array,
  i16: Int16Array,
  u8: Uint8Array,
  i8: Int8Array,
} as const;

type SliceArray<T extends Slice['type']> = InstanceType<(typeof CONSTRUCTORS)[T]>;

function reader(buffer: ArrayBuffer, start: number) {
  return function read<T extends Slice['type']>(slice: Slice<T>): SliceArray<T> {
    const Kind = CONSTRUCTORS[slice.type];
    const values = new Kind(buffer, start + slice.at, slice.length);
    const stride = slice.delta ?? 0;
    if (stride > 0) for (let i = stride; i < values.length; i++) values[i] += values[i - stride];
    // SAFETY: the constructor was picked by the slice's own type tag.
    return values as SliceArray<T>;
  };
}

type Read = ReturnType<typeof reader>;

function unpack(values: Uint16Array, min: number[], scale: number[]): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = min[i % 3] + values[i] * scale[i % 3];
  return out;
}

function spread(values: Int16Array, scale: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = values[i] * scale;
  return out;
}

function decodePart(read: Read, part: BakedHeader['parts'][number]): BakedPart {
  return {
    name: part.name,
    material: part.material,
    doubleSide: part.doubleSide,
    lined: part.lined,
    outline: part.outline,
    map: part.map,
    index: read(part.index),
    position: unpack(read(part.position.data), part.position.min, part.position.scale),
    normal: read(part.normal),
    uv: read(part.uv),
    skinIndex: read(part.skinIndex),
    skinWeight: read(part.skinWeight),
    morphs: part.morphs.map((morph) => ({ name: morph.name, deltas: spread(read(morph.data), morph.scale) })),
  };
}

function decodeField(read: Read, field: FieldRef) {
  return { ...field, value: read(field.value) };
}

function decodeSkin(read: Read, skin: SkinRef): [number, number][][] {
  const counts = read(skin.counts);
  const bones = read(skin.bones);
  const weights = read(skin.weights);
  let at = 0;
  return Array.from(counts, (count) => Array.from({ length: count }, (): [number, number] => {
    const influence: [number, number] = [bones[at], weights[at]];
    at++;
    return influence;
  }));
}

function decodeSolids(read: Read, solids: BakedHeader['solids']): BakedSolids {
  return {
    boneOf: solids.boneOf,
    bones: solids.bones.map((b) => ({
      bone: b.bone,
      group: b.group,
      field: decodeField(read, b.field),
      points: b.points && read(b.points),
      on: b.on,
    })),
    segments: solids.segments.map((s) => ({
      chain: s.chain,
      segment: s.segment,
      group: s.group,
      field: decodeField(read, s.field),
      points: read(s.points),
      skin: decodeSkin(read, s.skin),
    })),
    sheets: solids.sheets.map((s) => ({
      chain: s.chain,
      segment: s.segment,
      group: s.group,
      points: read(s.points),
      skin: decodeSkin(read, s.skin),
    })),
  };
}

export function decodeMascot(buffer: ArrayBuffer, id: MascotId): BakedMascot {
  const bytes = new Uint8Array(buffer, 0, Math.min(8, buffer.byteLength));
  if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== MAGIC) {
    throw new Error(`the file of ${id} is not a baked mascot`);
  }
  const length = new DataView(buffer).getUint32(4, true);
  // SAFETY: the magic matched, so the header was written by bake/encode.js for this layout; the version is checked next.
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as BakedHeader;
  if (header.format !== FORMAT_VERSION || header.id !== id) {
    throw new Error(`the file of ${id} holds ${header.id} in format ${header.format}, not ${FORMAT_VERSION}: bake it again`);
  }
  const read = reader(buffer, Math.ceil((8 + length) / 8) * 8);
  return {
    id,
    rig: header.rig,
    materials: header.materials,
    blinks: header.blinks,
    maps: header.maps.map((map) => ({ anisotropy: map.anisotropy, webp: read(map.data) })),
    parts: header.parts.map((part) => decodePart(read, part)),
    solids: decodeSolids(read, header.solids),
  };
}
