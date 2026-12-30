import { H, LAYER_GAP, SPRING } from './constants.js';
import { NEAR } from './layer-contacts.js';
import { createSearch } from './search.js';

export function createState(model, defaults) {
  const n = model.count;
  const a = model.anchorCount;
  const colliders = model.colliders.length;
  const transforms = () => ({ pos: new Float64Array(a * 3), quat: new Float64Array(a * 4) });
  const state = {
    model,
    x: new Float64Array(n * 3),
    xp: new Float64Array(n * 3),
    goal: new Float64Array(n * 3),
    local: new Float64Array(n * 3),
    localPrev: new Float64Array(n * 3),
    out: new Float64Array(n * 3),

    frame: transforms(),
    now: transforms(),
    tick: transforms(),
    target: transforms(),
    sub: transforms(),
    subPrev: transforms(),
    delta: transforms(),

    colA: new Float64Array(colliders * 3),
    colB: new Float64Array(colliders * 3),
    colAp: new Float64Array(colliders * 3),
    colBp: new Float64Array(colliders * 3),

    invMass: new Float64Array(n),
    radius: new Float64Array(n),
    stiff: new Float64Array(n),
    damp: new Float64Array(n),
    air: new Float64Array(n),
    gravityScale: new Float64Array(n),
    follow: new Float64Array(n),
    localMix: new Float64Array(n),
    coneCos: new Float64Array(n),
    inward: new Float64Array(n),
    back: new Float64Array(n),
    front: new Float64Array(n),
    flare: new Float64Array(n),
    raise:  ([]),
    spin: 0,
    spinRate: 0,
    spinSpeed: 0,
    calm: 0,
    awake: 1,
    before: new Float64Array(n * 3),
    left: new Float64Array(n * 3),
    closing: 0,
    tangled: 0,
    lost: new Uint16Array(n),
    guard: new Float64Array(n * 3),
    ringCentre: model.sheets.map((s) => Float64Array.from({ length: s.rows * 2 }, (_, k) => (s.ring ? (k % 2 ? s.ring[k >> 1].z : s.ring[k >> 1].x) : 0))),
    work: { angle: new Float64Array(model.cols), radius: new Float64Array(model.cols), moved: new Uint8Array(model.cols) },
    maxDist: new Float64Array(n),
    pad: new Float64Array(model.bodyRest.length),
    friction: new Float64Array(n),
    sheetRadius: new Float64Array(model.sheets.length),
    sheetThickness: new Float64Array(model.sheets.length),
    sheetMass: new Float64Array(model.sheets.length),

    near: new Int32Array(model.samples.length * NEAR),
    nearCount: new Uint8Array(model.samples.length),
    search: createSearch(model),
    boxes: model.sheets.map((s) => new Float64Array(s.tris.length * 2)),

    surfaces:  (null),
    surface:  (null),
    behind: null,

    wind: new Float64Array(3),
    gravity: new Float64Array([0, -9.81, 0]),
    accumulator: 0,
    ticks: 0,
    settings: Object.fromEntries(model.groups.map((g) => [g, { ...defaults[g] }])),
  };
  applySettings(state);
  return state;
}

const perSubstep = (per60th) => 1 - (1 - Math.min(0.999, Math.max(0, per60th))) ** (H * 60);

export function applySettings(state) {
  const { model } = state;
  const chainLength = model.chains.map((c, ci) => model.rootArc[model.chainStart[ci] + model.chainCount[ci] - 1]);
  for (let i = 0; i < model.count; i++) {
    const s = state.settings[model.groups[model.group[i]]];
    const along = chainLength[model.chain[i]] > 0 ? model.rootArc[i] / chainLength[model.chain[i]] : 0;
    state.invMass[i] = model.pinned[i] ? 0 : 1 / Math.max(1e-4, s.mass);
    state.radius[i] = s.radius;
    state.flare[i] = s.flare ?? 0;
    state.inward[i] = s.inward ?? Infinity;
    state.back[i] = s.back ?? Infinity;
    state.front[i] = s.front ?? Infinity;
    state.stiff[i] = Math.min(1, s.stiffness * SPRING * H * H * (1 + ((s.tip ?? 1) - 1) * along));
    state.damp[i] = perSubstep(s.drag);
    state.air[i] = Math.min(1, (s.air ?? 0.5) * H);
    state.gravityScale[i] = s.gravity;
    state.follow[i] = s.follow ?? 0;
    state.localMix[i] = s.local ?? 0;
    const joint = i - model.chainStart[model.chain[i]];
    const joints = model.chainCount[model.chain[i]] - 1;
    state.coneCos[i] = s.cone && joint > 0 ? Math.cos(s.cone[0] + (s.cone[1] - s.cone[0]) * (joints > 1 ? (joint - 1) / (joints - 1) : 0)) : -1;
    state.maxDist[i] = 2 * Math.sin(Math.min(Math.PI, s.limit ?? Math.PI) / 2) * model.rootArc[i];
    state.friction[i] = perSubstep(s.friction ?? 0.2);
  }
  model.sheets.forEach((sheet, s) => {
    const { radius, mass } = state.settings[sheet.group];
    state.sheetRadius[s] = radius;
    state.sheetMass[s] = mass;
    state.sheetThickness[s] = sheet.under.reduce((sum, group) => sum + (state.settings[group].radius + LAYER_GAP), radius);
  });
  model.chains.forEach((c, ci) => {
    state.raise[ci] = model.raise[ci] ? (state.settings[c.group].raise ?? null) : null;
  });
  for (let p = 0; p < model.bodyRest.length; p++) {
    const b = model.segB[model.bodyPairs[p * 2]];
    const col = model.colliders[model.bodyPairs[p * 2 + 1]];
    state.pad[p] = state.settings[model.groups[model.group[b]]].pad?.[col.group] ?? 0;
  }
}
