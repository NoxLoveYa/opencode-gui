import { collectParts } from '@source/character.js';
import { getCharacter } from '@source/characters/index.js';
import { validatePart } from '@source/parts/validate.js';
import { 'buildShapes' as buildSolids } from '@source/physics/shapes/build.js';
import { resolveRig } from '@source/rig/resolve.js';
import { FACES, MOUTHS } from '../../src/actor/acts';
import { decodeMascot } from '../../src/baked/format';
import { encode } from './encode';

globalThis.document ??= { createElement: () => new OffscreenCanvas(1, 1) };

const BLUSH = 'blush';
const WORN = [...FACES, ...MOUTHS, 'blink'];

async function pixels(image) {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

async function atlas(texture) {
  const canvas = texture.image;
  const painted = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 1 });
  if (blob.type !== 'image/webp') throw new Error('this browser cannot write WebP');
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const decoded = await pixels(bitmap);
  let changed = 0;
  let clear = 0;
  for (let i = 0; i < painted.length; i += 4) {
    if (painted[i + 3] < 255) clear++;
    if (Math.abs(painted[i] - decoded[i]) + Math.abs(painted[i + 1] - decoded[i + 1]) + Math.abs(painted[i + 2] - decoded[i + 2]) > 0) changed++;
  }
  return {
    webp: new Uint8Array(await blob.arrayBuffer()),
    anisotropy: texture.anisotropy,
    note: `atlas ${canvas.width}x${canvas.height}: ${blob.size} bytes, ${changed} pixels changed, ${clear} not opaque`,
  };
}

function plain(value, path) {
  if (Array.isArray(value)) return value.map((v, i) => plain(v, `${path}[${i}]`));
  if (value && value.constructor === Object) {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, plain(v, `${path}.${k}`)]));
  }
  if (value === null || value === true || value === false || Number.isFinite(value) || String(value) === value) return value;
  throw new Error(`${path} cannot be stored: ${String(value)}`);
}

function near(what, stored, source, within) {
  if (stored.length !== source.length) throw new Error(`${what}: ${stored.length} values came back for ${source.length}`);
  for (let i = 0; i < source.length; i++) {
    if (!(Math.abs(stored[i] - source[i]) <= within)) throw new Error(`${what}: value ${i} came back as ${stored[i]}, not ${source[i]}`);
  }
}

function compare(back, parts, solids) {
  back.parts.forEach((part, i) => {
    const { attributes, index, morphs } = parts[i];
    near(`${part.name} position`, part.position, attributes.position.array, 5e-5);
    near(`${part.name} normal`, Array.from(part.normal, (v) => v / 32767), attributes.normal.array, 5e-5);
    near(`${part.name} uv`, part.uv instanceof Uint16Array ? Array.from(part.uv, (v) => v / 65535) : part.uv, attributes.uv.array, 2e-5);
    near(`${part.name} bones`, part.skinIndex, attributes.skinIndex.array, 0);
    near(`${part.name} weights`, Array.from(part.skinWeight, (v) => v / 65535), attributes.skinWeight.array, 2e-5);
    if (index) near(`${part.name} triangles`, part.index, index, 0);
    for (const morph of part.morphs) near(`${part.name} ${morph.name}`, morph.deltas, morphs[morph.name], 5e-6);
  });
  for (const list of ['bones', 'segments']) {
    back.solids[list].forEach((solid, i) => {
      const source = solids[list][i].field.value;
      near(`distances of ${list} ${i}`, Array.from(solid.field.value, (v) => v * solid.field.step), source, solid.field.step / 2 + 1e-7);
    });
  }
}

function worn(morphs) {
  if (!morphs) return [];
  return WORN.map((name) => {
    if (!morphs[name]) throw new Error(`the source has no face ${name}`);
    return [name, morphs[name]];
  }).filter(([, deltas]) => deltas.some((v) => v !== 0));
}

function blinkShares(blinks) {
  return Object.fromEntries(FACES.map((name) => {
    const [feeling, part] = name.split(':');
    return [name, part === 'eyes' ? blinks[feeling] : 1];
  }));
}

async function pack(id) {
  const def = getCharacter(id);
  const rig = resolveRig(def.rig);
  const { 'shapes': body } = rig.spec;
  const maps = [];
  const seen = new Map();
  const parts = [];
  const notes = [];
  for (const part of collectParts(def, rig, { lod: 0, faceParts: true })) {
    validatePart(part, rig, def.materials);
    const morphs = worn(part.morphs);
    if (part.name === BLUSH && morphs.length === 0) continue;
    if (part.map && !seen.has(part.map)) {
      seen.set(part.map, maps.length);
      const map = await atlas(part.map);
      notes.push(map.note);
      maps.push(map);
    }
    parts.push({
      name: part.name,
      material: part.material,
      doubleSide: Boolean(part.doubleSide),
      lined: Boolean(part.lined),
      outline: part.outline === false ? 0 : part.outline ?? 1,
      map: part.map ? seen.get(part.map) : -1,
      attributes: part.geometry.attributes,
      index: part.geometry.index?.array ?? null,
      morphs: Object.fromEntries(morphs),
    });
  }
  const baked = plain({
    bones: rig.bones,
    humanoidNames: rig.humanoidNames,
    chains: rig.chains,
    colliders: rig.colliders,
    floor: rig.floor,
    layers: rig.layers,
    apart: rig.apart,
    abreast: rig.abreast,
    behind: rig.spec.behind ?? null,
    finger: body?.finger ?? 0,
    physics: rig.spec.physics,
    skirtLevels: rig.spec.skirt.levels,
  }, 'rig');
  const vertices = parts.reduce((sum, part) => sum + part.attributes.position.count, 0);
  const triangles = parts.reduce((sum, part) => sum + (part.index ? part.index.length : part.attributes.position.count) / 3, 0);
  const solids = buildSolids(rig);
  const { file, sizes } = encode({
    id,
    terms: def.output.terms,
    rig: baked,
    materials: plain(def.materials, 'materials'),
    blinks: plain(blinkShares(def.blinks), 'blinks'),
    maps,
    parts,
    solids,
  });
  compare(decodeMascot(file.slice().buffer, id), parts, solids);
  notes.unshift(`${id}: ${parts.length} parts, ${rig.bones.length} bones, ${vertices} vertices, ${triangles} triangles`);
  notes.push(`unpacked bytes: ${JSON.stringify(sizes)}`);
  return { file, notes: notes.join('\n  ') };
}

self.onmessage = async ({ data }) => {
  const started = performance.now();
  try {
    const { file, notes } = await pack(data);
    self.postMessage({ file, notes: `${notes}\n  built in ${Math.round(performance.now() - started)} ms` }, [file.buffer]);
  } catch (error) {
    self.postMessage({ error: String(error.stack ?? error) });
  }
};
