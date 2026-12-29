import { gatherSheets, gatherStrands } from './body-contacts.js';
import { findNearTriangles, gatherStrandPairs } from './layer-contacts.js';
import { findSurfaces } from './surface-contacts.js';

const MOVED = 0.006;
const TURNED = 0.9999;
const SPARE = 0.03;

export function createSearch(model) {
  return {
    due: 0,
    x: new Float64Array(model.count * 3).fill(Infinity),
    pos: new Float64Array(model.anchorCount * 3),
    quat: new Float64Array(model.anchorCount * 4),
    sheets: model.sheets.map((s) => ({ tris: new Int32Array(s.restDist.length), first: new Int32Array(s.colliders.length + 1) })),
    strands: new Int32Array(model.bodyRest.length),
    strandCount: 0,
    strandPairs: new Int32Array(model.strandRest.length),
    strandPairCount: 0,
  };
}

function moved({ x, sub, search }) {
  for (let k = 0; k < x.length; k++) if (!(Math.abs(x[k] - search.x[k]) < MOVED)) return true;
  const { pos, quat } = search;
  for (let k = 0; k < pos.length; k++) if (Math.abs(sub.pos[k] - pos[k]) > MOVED) return true;
  for (let k = 0; k < quat.length; k += 4) {
    const dot = quat[k] * sub.quat[k] + quat[k + 1] * sub.quat[k + 1] + quat[k + 2] * sub.quat[k + 2] + quat[k + 3] * sub.quat[k + 3];
    if (Math.abs(dot) < TURNED) return true;
  }
  return false;
}

export function searchContacts(state) {
  const { x, sub, search, ticks } = state;
  if (moved(state)) {
    search.due = 2;
    search.x.set(x);
    search.pos.set(sub.pos);
    search.quat.set(sub.quat);
  }
  if (search.due === 0) return;
  search.due--;
  gatherSheets(state, SPARE);
  gatherStrands(state, SPARE);
  gatherStrandPairs(state, SPARE);
  findNearTriangles(state);
  if (state.surfaces && ticks % 2 === 0) findSurfaces(state);
}
