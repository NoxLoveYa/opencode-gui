import { FIELD_LEVELS, FORMAT_VERSION, MAGIC } from '../../src/baked/format';
import { BAND } from '../../src/physics/collision/field.js';

const TYPES = new Map([[Float64Array, 'f64'], [Float32Array, 'f32'], [Uint32Array, 'u32'], [Uint16Array, 'u16'], [Int16Array, 'i16'], [Uint8Array, 'u8'], [Int8Array, 'i8']]);

function createBlobs() {
  const list = [];
  const sizes = {};
  let at = 0;
  return {
    sizes,
    add(kind, values, stride = 0) {
      const array = stride ? values.slice() : values;
      for (let i = array.length - 1; stride && i >= stride; i--) array[i] -= array[i - stride];
      const slice = { type: TYPES.get(array.constructor), at, length: array.length, delta: stride || undefined };
      const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
      list.push({ at, bytes });
      sizes[kind] = (sizes[kind] ?? 0) + bytes.length;
      at += Math.ceil(bytes.length / 8) * 8;
      return slice;
    },
    join(header) {
      const text = new TextEncoder().encode(JSON.stringify(header));
      const start = Math.ceil((8 + text.length) / 8) * 8;
      const out = new Uint8Array(start + at);
      out.set(new TextEncoder().encode(MAGIC), 0);
      new DataView(out.buffer).setUint32(4, text.length, true);
      out.set(text, 8);
      for (const blob of list) out.set(blob.bytes, start + blob.at);
      return out;
    },
  };
}

function quantizePositions(values) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < values.length; i++) {
    min[i % 3] = Math.min(min[i % 3], values[i]);
    max[i % 3] = Math.max(max[i % 3], values[i]);
  }
  const scale = min.map((v, k) => (max[k] - v) / 65535 || 1);
  const data = Uint16Array.from(values, (v, i) => Math.round((v - min[i % 3]) / scale[i % 3]));
  return { data, min, scale };
}

const toInt16 = (values) => Int16Array.from(values, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767));
const toUint16 = (values) => Uint16Array.from(values, (v) => Math.round(Math.max(0, Math.min(1, v)) * 65535));

function encodeMorph(blobs, name, deltas) {
  let most = 0;
  for (const v of deltas) most = Math.max(most, Math.abs(v));
  const scale = most / 32767 || 1;
  return { name, scale, data: blobs.add('morphs', Int16Array.from(deltas, (v) => Math.round(v / scale))) };
}

function encodePart(blobs, part, bones) {
  const { attributes, index, morphs } = part;
  const position = quantizePositions(attributes.position.array);
  const inUnit = attributes.uv.array.every((v) => v >= 0 && v <= 1);
  const vertices = attributes.position.array.length / 3;
  const Index = vertices > 65535 ? Uint32Array : Uint16Array;
  const Bone = bones > 256 ? Uint16Array : Uint8Array;
  const indices = index ? Index.from(index) : Index.from({ length: vertices }, (_, i) => i);
  const uv = inUnit
    ? blobs.add('uv', toUint16(attributes.uv.array), 2)
    : blobs.add('uv', Float32Array.from(attributes.uv.array));
  return {
    name: part.name,
    material: part.material,
    doubleSide: part.doubleSide,
    lined: part.lined,
    outline: part.outline,
    map: part.map,
    index: blobs.add('index', indices, 1),
    position: { data: blobs.add('position', position.data, 3), min: position.min, scale: position.scale },
    normal: blobs.add('normal', toInt16(attributes.normal.array)),
    uv,
    skinIndex: blobs.add('skin', Bone.from(attributes.skinIndex.array)),
    skinWeight: blobs.add('skin', toUint16(attributes.skinWeight.array)),
    morphs: Object.entries(morphs ?? {}).map(([name, deltas]) => encodeMorph(blobs, name, deltas)),
  };
}

function encodeSolids(blobs, solids) {
  const step = BAND / FIELD_LEVELS;
  const field = ({ origin, size, centre, radius, value }) => {
    const levels = Int8Array.from(value, (v) => {
      if (Math.abs(v) > BAND + 1e-6) throw new Error(`a distance of ${v} is outside the band`);
      return Math.round(v / step);
    });
    return { origin: [...origin], size, centre, radius, step, value: blobs.add('fields', levels, 1) };
  };
  const points = (list) => blobs.add('points', Float64Array.from(list));
  const skin = (list) => ({
    counts: blobs.add('points', Uint8Array.from(list, (influences) => influences.length)),
    bones: blobs.add('points', Uint16Array.from(list.flatMap((influences) => influences.map(([bone]) => bone)))),
    weights: blobs.add('points', Float64Array.from(list.flatMap((influences) => influences.map(([, weight]) => weight)))),
  });
  return {
    boneOf: solids.boneOf,
    bones: solids.bones.map((b) => ({ bone: b.bone, group: b.group, field: field(b.field), points: b.points && points(b.points), on: b.on })),
    segments: solids.segments.map((s) => ({ chain: s.chain, segment: s.segment, group: s.group, field: field(s.field), points: points(s.points), skin: skin(s.skin) })),
    sheets: solids.sheets.map((s) => ({ chain: s.chain, segment: s.segment, group: s.group, points: points(s.points), skin: skin(s.skin) })),
  };
}

export function encode({ id, terms, rig, materials, blinks, maps, parts, solids }) {
  const blobs = createBlobs();
  const header = {
    format: FORMAT_VERSION,
    id,
    terms: { copyright: terms.copyright, references: terms.references },
    rig,
    materials,
    blinks,
    maps: maps.map(({ webp, anisotropy }) => ({ data: blobs.add('atlases', webp), anisotropy })),
    parts: parts.map((part) => encodePart(blobs, part, rig.bones.length)),
    solids: encodeSolids(blobs, solids),
  };
  const file = blobs.join(header);
  return { file, sizes: blobs.sizes };
}
