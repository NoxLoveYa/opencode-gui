import { collideFloor, collideSheets, collideStrands, updateColliders } from './body-contacts.js';
import { CALM_AFTER, CALM_RAMP, DISTURBED_FOR, GUARD, MAX_FRAME, MAX_TRAVEL, MAX_TURN, SUBSTEPS, TELEPORT_ANGLE, TELEPORT_DISTANCE, TICK } from './constants.js';
import { hang, holdForm, integrate, keepAbreast, keepLengths, keepLength, updateDeltas, updateGoals, updateVirtualAnchors, weave } from './dynamics.js';
import { collideSheetLayers, collideStrandPairs } from './layer-contacts.js';
import { quatDivide, quatLerp, quatMultiply, rotate } from './math.js';
import { buildModel } from './model.js';
import { searchContacts } from './search.js';
import { guardSheets } from './sheet-guard.js';
import { buildSurfaces, collideSurfaces, createSurfaceState } from './surface-contacts.js';
import { updateSpin } from './shaping.js';
import { applySettings, createState } from './state.js';
import { buildGuard, keepBehind } from './wing-guard.js';

const V = new Float64Array(3);
const Q = new Float64Array(4);
const D = new Float64Array(4);
const UNIT = new Float64Array([0, 0, 0, 1]);

function copy(to, from) {
  to.pos.set(from.pos);
  to.quat.set(from.quat);
}

function blend(out, from, to, t, anchors) {
  for (let a = 0; a < anchors; a++) {
    for (let d = 0; d < 3; d++) out.pos[a * 3 + d] = from.pos[a * 3 + d] + (to.pos[a * 3 + d] - from.pos[a * 3 + d]) * t;
    quatLerp(out.quat, a * 4, from.quat, a * 4, to.quat, a * 4, t);
  }
}

function toLocal(state, frame, out) {
  const { model, x } = state;
  for (let i = 0; i < model.count; i++) {
    const a = model.chainAnchor[model.chain[i]];
    const k = i * 3;
    quatDivide(Q, 0, frame.quat, a * 4, UNIT, 0);
    rotate(V, 0, Q, 0, x[k] - frame.pos[a * 3], x[k + 1] - frame.pos[a * 3 + 1], x[k + 2] - frame.pos[a * 3 + 2]);
    out[k] = V[0];
    out[k + 1] = V[1];
    out[k + 2] = V[2];
  }
}

function substep(state, t) {
  const { model, sub, subPrev, tick, target } = state;
  copy(subPrev, sub);
  blend(sub, tick, target, (t + 1) / SUBSTEPS, model.anchorNames.length);
  updateVirtualAnchors(state, sub);
  updateDeltas(state);
  updateGoals(state, sub);
  integrate(state, (state.ticks + (t + 1) / SUBSTEPS) * TICK);
  holdForm(state);
  updateColliders(state);
  if (t === 0) searchContacts(state);
  weave(state);
  keepAbreast(state);
  keepLengths(state, false);
  collideStrands(state);
  collideStrandPairs(state);
  collideSheets(state);
  collideSheetLayers(state);
  if (state.surfaces && t % 2 === 1) collideSurfaces(state);
  collideFloor(state);
  guardSheets(state);
  weave(state, true);
  keepLengths(state, true);
  if (state.behind) keepBehind(state);
  hang(state, sub);
}

function limitJumps(target, tick, anchors) {
  const travel = MAX_TRAVEL * TICK;
  const turn = Math.cos((MAX_TURN * TICK) / 2);
  for (let a = 0; a < anchors; a++) {
    const p = a * 3, q = a * 4;
    const dx = target.pos[p] - tick.pos[p], dy = target.pos[p + 1] - tick.pos[p + 1], dz = target.pos[p + 2] - tick.pos[p + 2];
    const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (far > travel) {
      const s = travel / far;
      target.pos[p] = tick.pos[p] + dx * s;
      target.pos[p + 1] = tick.pos[p + 1] + dy * s;
      target.pos[p + 2] = tick.pos[p + 2] + dz * s;
    }
    let dot = 0;
    for (let d = 0; d < 4; d++) dot += target.quat[q + d] * tick.quat[q + d];
    dot = Math.min(1, Math.abs(dot));
    if (dot < turn) quatLerp(target.quat, q, tick.quat, q, target.quat, q, (MAX_TURN * TICK) / (2 * Math.acos(dot)));
  }
}

function updateCalm(state) {
  const { tick, target, model, wind } = state;
  let moved = wind[0] !== 0 || wind[1] !== 0 || wind[2] !== 0 || state.tangled > GUARD.wake;
  state.tangled = 0;
  for (let k = 0; !moved && k < model.anchorNames.length * 3; k++) moved = Math.abs(target.pos[k] - tick.pos[k]) > 2e-5;
  for (let k = 0; !moved && k < model.anchorNames.length * 4; k++) moved = Math.abs(target.quat[k] - tick.quat[k]) > 1e-4;
  state.calm = moved ? Math.min(0, state.calm) : state.calm + TICK;
  if (disturbed(state)) state.calm = -DISTURBED_FOR;
  const k = Math.min(1, Math.max(0, (state.calm - CALM_AFTER) / CALM_RAMP));
  state.awake = 1 - k * k * (3 - 2 * k);
}

function doze(state) {
  const { x, xp, before, awake } = state;
  if (awake === 1) return;
  for (let k = 0; k < x.length; k++) {
    const speed = (x[k] - xp[k]) * awake;
    x[k] = before[k] + (x[k] - before[k]) * awake;
    xp[k] = x[k] - speed;
  }
  restretch(state);
}

function restretch(state) {
  const { model } = state;
  for (let c = 0; c < model.chains.length; c++) {
    const start = model.chainStart[c];
    if (!state.settings[model.groups[model.group[start]]].taut) continue;
    for (let i = start + 1; i < start + model.chainCount[c]; i++) keepLength(state, i, 1);
  }
}

function disturbed(state) {
  const { x, left } = state;
  for (let k = 0; k < x.length; k++) if (x[k] !== left[k]) return true;
  return false;
}

function runTick(state) {
  updateCalm(state);
  updateSpin(state);
  state.before.set(state.x);
  for (let s = 0; s < SUBSTEPS; s++) substep(state, s);
  doze(state);
  state.left.set(state.x);
  copy(state.tick, state.target);
  state.ticks++;
  state.localPrev.set(state.local);
  toLocal(state, state.tick, state.local);
}

function teleport(state) {
  const { model, x, xp, frame, now } = state;
  const h = model.hipsAnchor;
  quatDivide(Q, 0, frame.quat, h * 4, UNIT, 0);
  quatMultiply(D, 0, now.quat, h * 4, Q, 0);
  const move = (p) => {
    for (let k = 0; k < p.length; k += 3) {
      rotate(V, 0, D, 0, p[k] - frame.pos[h * 3], p[k + 1] - frame.pos[h * 3 + 1], p[k + 2] - frame.pos[h * 3 + 2]);
      p[k] = now.pos[h * 3] + V[0];
      p[k + 1] = now.pos[h * 3 + 1] + V[1];
      p[k + 2] = now.pos[h * 3 + 2] + V[2];
    }
  };
  move(x);
  move(xp);
  state.left.set(x);
  for (const t of [frame, state.tick, state.sub, state.subPrev]) copy(t, now);
  updateVirtualAnchors(state, state.tick);
  updateVirtualAnchors(state, state.sub);
  updateColliders(state);
  updateColliders(state);
  toLocal(state, state.tick, state.local);
  state.localPrev.set(state.local);
}

function jumped(state) {
  const { frame, now } = state;
  const h = state.model.hipsAnchor;
  const dx = now.pos[h * 3] - frame.pos[h * 3], dy = now.pos[h * 3 + 1] - frame.pos[h * 3 + 1], dz = now.pos[h * 3 + 2] - frame.pos[h * 3 + 2];
  if (dx * dx + dy * dy + dz * dz > TELEPORT_DISTANCE ** 2) return true;
  let dot = 0;
  for (let d = 0; d < 4; d++) dot += frame.quat[h * 4 + d] * now.quat[h * 4 + d];
  return 2 * Math.acos(Math.min(1, Math.abs(dot))) > TELEPORT_ANGLE;
}

function present(state) {
  const { model, local, localPrev, out, now, accumulator } = state;
  const t = accumulator / TICK;
  for (let i = 0; i < model.count; i++) {
    const a = model.chainAnchor[model.chain[i]];
    const k = i * 3;
    rotate(
      V, 0, now.quat, a * 4,
      localPrev[k] + (local[k] - localPrev[k]) * t,
      localPrev[k + 1] + (local[k + 1] - localPrev[k + 1]) * t,
      localPrev[k + 2] + (local[k + 2] - localPrev[k + 2]) * t,
    );
    out[k] = now.pos[a * 3] + V[0];
    out[k + 1] = now.pos[a * 3 + 1] + V[1];
    out[k + 2] = now.pos[a * 3 + 2] + V[2];
  }
}

export function createSolver(rig, solids = null) {
  const model = buildModel(rig, solids);
  const state = createState(model, rig.spec.physics);
  state.behind = buildGuard(model, solids);
  if (solids) {
    state.surfaces = buildSurfaces(model, solids);
    state.surface = createSurfaceState(model, state.surfaces);
  }

  return {
    model,
    state,
    reset() {
      state.spin = 0;
      state.spinRate = 0;
      state.spinSpeed = 0;
      state.calm = 0;
      state.awake = 1;
      state.closing = 0;
      state.tangled = 0;
      state.lost.fill(0);
      if (state.behind) state.behind.fresh = true;
      for (const t of [state.frame, state.tick, state.target, state.sub, state.subPrev]) copy(t, state.now);
      updateGoals(state, state.sub);
      state.x.set(state.goal);
      for (const t of [state.tick, state.sub, state.subPrev]) updateVirtualAnchors(state, t);
      updateGoals(state, state.sub);
      state.x.set(state.goal);
      state.xp.set(state.goal);
      state.left.set(state.goal);
      updateColliders(state);
      updateColliders(state);
      state.accumulator = 0;
      state.ticks = 0;
      toLocal(state, state.tick, state.local);
      state.localPrev.set(state.local);
      present(state);
    },
    step(dt) {
      if (jumped(state)) teleport(state);
      const span = Math.min(MAX_FRAME, Math.max(0, dt));
      if (span > 0) {
        const count = Math.floor((state.accumulator + span) / TICK + 1e-6);
        for (let n = 1; n <= count; n++) {
          const at = Math.min(1, (n * TICK - state.accumulator) / span);
          blend(state.target, state.frame, state.now, at, model.anchorNames.length);
          limitJumps(state.target, state.tick, model.anchorNames.length);
          runTick(state);
        }
        state.accumulator = Math.max(0, state.accumulator + span - count * TICK);
        copy(state.frame, state.now);
      }
      present(state);
    },
    setWind(x, y, z) {
      state.wind[0] = x;
      state.wind[1] = y;
      state.wind[2] = z;
    },
    setGravity(x, y, z) {
      const [oldX, oldY, oldZ] = state.gravity;
      state.gravity[0] = x;
      state.gravity[1] = y;
      state.gravity[2] = z;
      if (state.gravity[0] !== oldX || state.gravity[1] !== oldY || state.gravity[2] !== oldZ) state.calm = 0;
    },
    setGroup(group, settings) {
      if (!state.settings[group]) throw new Error(`unknown physics group: ${group} (${model.groups.join(', ')})`);
      Object.assign(state.settings[group], settings);
      applySettings(state);
    },
  };
}
