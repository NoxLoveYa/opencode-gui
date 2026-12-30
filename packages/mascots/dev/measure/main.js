import { drawn, frames, keep, objects, reset, scissored } from './probes';
import { createMascotView } from '../../src/index';
import { canvasFor, IDS, LAYOUTS, main, post, sleep, until } from '../shared/page';

const lines = [];
const failures = [];
const say = async (line) => {
  lines.push(line);
  await post('log', line);
};
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(name);
  return say(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

function mount(layout = LAYOUTS.stage, canvas = canvasFor(layout)) {
  const seen = [];
  let moves = true;
  let talking = true;
  const view = createMascotView(canvas, {
    moves: () => moves,
    mouth: () => ({ visemes: { aa: talking ? 0.4 : 0 }, talking }),
    onStatus: (status) => seen.push({ ...status, at: performance.now() }),
  });
  view.setLayout(layout);
  const wait = async (what, match, from = 0) => {
    await until(what, () => seen.slice(from).some((s) => match(s) || s.state === 'failed'), 30_000);
    const failed = seen.slice(from).find((s) => s.state === 'failed');
    if (failed && !match(failed)) throw failed.error;
    return seen.slice(from).find(match);
  };
  return {
    canvas,
    view,
    seen,
    still(on) {
      moves = !on;
    },
    quiet() {
      talking = false;
    },
    wait,
    async show(id) {
      const from = seen.length;
      view.want(id);
      return (await wait(`${id} to be shown`, (s) => s.state === 'shown' && s.id === id, from)).ms;
    },
    release() {
      view.dispose();
      canvas.remove();
    },
  };
}

function painted(canvas) {
  const probe = document.createElement('canvas');
  probe.width = 120;
  probe.height = 80;
  const context = probe.getContext('2d', { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, probe.width, probe.height);
  const data = context.getImageData(0, 0, probe.width, probe.height).data;
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 8) count++;
  return count / (probe.width * probe.height);
}

const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))] ?? NaN;
const heap = async () => {
  globalThis.gc?.();
  await sleep(200);
  globalThis.gc?.();
  return performance.memory.usedJSHeapSize / 1e6;
};
const browser = async () => {
  const response = await fetch('/memory', { method: 'POST' });
  return Number(await response.text());
};

async function swapLength() {
  await sleep(400);
  await until('the swap to end', () => performance.now() - (scissored.at(-1) ?? Infinity) > 300, 20_000);
}

async function loading() {
  for (const id of IDS) {
    const one = mount();
    const cold = await one.show(id);
    await sleep(2000);
    one.release();
    await sleep(100);
    const two = mount();
    const again = await two.show(id);
    two.release();
    await say(`${id}: want to shown, first canvas ${cold.toFixed(0)} ms; a new canvas later ${again.toFixed(0)} ms`);
  }
}

async function swapping() {
  const one = mount();
  await one.show('claude');
  await sleep(1500);
  for (const [id, prepared] of [['astra', false], ['whale', true], ['claude', true], ['astra', false]]) {
    if (prepared) {
      one.view.prepare(id);
      await sleep(1500);
    }
    scissored.length = 0;
    const asked = performance.now();
    const ms = await one.show(id);
    await swapLength();
    await say(`swap to ${id}${prepared ? ' (prepared)' : ''}: shown after ${ms.toFixed(0)} ms, done after ${(scissored.at(-1) - asked).toFixed(0)} ms`);
  }
  one.still(true);
  scissored.length = 0;
  await one.show('whale');
  await swapLength();
  await check('reduced motion swaps in a short fade', scissored.at(-1) - scissored[0] < 450, `${(scissored.at(-1) - scissored[0]).toFixed(0)} ms`);
  one.release();
}

async function frameTimes() {
  for (const kind of ['stage', 'companion', 'bust']) {
    for (const id of IDS) {
      const one = mount(LAYOUTS[kind]);
      await one.show(id);
      await sleep(1500);
      reset(one.canvas.getContext('webgl2'));
      await sleep(3000);
      await say(`frame ${kind} ${id}: cpu ${at(frames.cpu, 0.5).toFixed(1)} ms (95th ${at(frames.cpu, 0.95).toFixed(1)}), gpu ${at(frames.gpu, 0.5).toFixed(1)} ms (95th ${at(frames.gpu, 0.95).toFixed(1)}), interval ${at(frames.gap, 0.5).toFixed(1)} ms, ${one.canvas.width}x${one.canvas.height}`);
      reset();
      one.release();
      await sleep(100);
    }
  }
}

async function pacing() {
  const one = mount();
  await one.show('claude');
  await sleep(4000);
  const perSecond = async (seconds) => {
    const from = drawn.count;
    await sleep(seconds * 1000);
    return (drawn.count - from) / seconds;
  };
  const speaking = await perSecond(2);
  one.quiet();
  await sleep(3000);
  const idle = await perSecond(3);
  one.view.act('explain');
  const woken = await perSecond(1);
  one.still(true);
  await sleep(2500);
  const still = await perSecond(6);
  await check('draws at full rate while speaking', speaking > 45 && speaking < 95, `${speaking.toFixed(1)} a second`);
  await check('draws about 30 times a second while idle', idle > 20 && idle < 40, `${idle.toFixed(1)} a second`);
  await check('is back at full rate for a gesture', woken > 45, `${woken.toFixed(1)} in the first second`);
  await check('draws only blinks with reduced motion', still < 12, `${still.toFixed(1)} a second`);
  one.release();
}

async function behaviour() {
  keep.picture = true;
  const one = mount();
  one.view.want('claude');
  one.view.want('astra');
  await one.wait('astra', (s) => s.state === 'shown');
  await sleep(2500);
  await check('the last want wins', one.seen.filter((s) => s.state === 'shown').every((s) => s.id === 'astra'), one.seen.map((s) => `${s.state} ${s.id ?? ''}`).join(', '));

  const before = frames.count;
  one.view.cover(true);
  await sleep(300);
  const covered = frames.count - before;
  one.view.cover(false);
  await sleep(300);
  await check('stops while covered and goes on after', covered <= 1 && frames.count - before > covered + 5, `${covered} frames covered`);

  let hidden = true;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
  const paused = frames.count;
  await sleep(300);
  const whileHidden = frames.count - paused;
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  await sleep(300);
  await check('stops while the page is hidden', whileHidden <= 1 && frames.count - paused > whileHidden + 5, `${whileHidden} frames hidden`);
  delete document.hidden;

  one.view.setLayout({ ...LAYOUTS.stage, kind: 'off' });
  const offFrom = frames.count;
  await sleep(300);
  const whileOff = frames.count - offFrom;
  one.view.setLayout(LAYOUTS.companion);
  await check('stops when off and is drawn at once when back', whileOff <= 1 && painted(one.canvas) > 0.05, `${whileOff} frames off, ${(painted(one.canvas) * 100).toFixed(0)} % painted`);

  const gaps = [];
  for (let i = 0; i < 12; i++) {
    const width = 700 + i * 41;
    one.canvas.style.width = `${width}px`;
    one.view.setLayout({ ...LAYOUTS.stage, width, x: width / 2, home: width / 2 });
    gaps.push(painted(one.canvas));
  }
  await check('never blank while resized', Math.min(...gaps) > 0.9, `least painted ${(Math.min(...gaps) * 100).toFixed(0)} %`);
  one.canvas.style.width = `${LAYOUTS.stage.width}px`;
  one.view.setLayout(LAYOUTS.stage);
  await sleep(300);

  const context = one.canvas.getContext('webgl2');
  const loser = context.getExtension('WEBGL_lose_context');
  let from = one.seen.length;
  loser.loseContext();
  await one.wait('suspended', (s) => s.state === 'suspended', from);
  await sleep(300);
  from = one.seen.length;
  loser.restoreContext();
  await one.wait('shown after the context came back', (s) => s.state === 'shown', from);
  const resumed = frames.count;
  await sleep(1000);
  await check('draws again after a lost context', frames.count - resumed > 20, `${frames.count - resumed} frames in a second`);
  await check('comes back after a lost context', painted(one.canvas) > 0.9 && context.getError() === 0, `${(painted(one.canvas) * 100).toFixed(0)} % painted`);

  from = one.seen.length;
  const asked = performance.now();
  one.view.want(null);
  await one.wait('empty', (s) => s.state === 'empty', from);
  await sleep(200);
  await check('leaves and the canvas is clear', painted(one.canvas) === 0, `empty after ${(performance.now() - asked - 200).toFixed(0)} ms`);
  const idle = frames.count;
  await sleep(300);
  await check('draws nothing once empty', frames.count - idle <= 1, `${frames.count - idle} frames`);
  await one.show('astra');
  await sleep(300);
  await check('comes back after leaving', painted(one.canvas) > 0.9, `${(painted(one.canvas) * 100).toFixed(0)} % painted`);

  const real = window.fetch;
  window.fetch = () => Promise.reject(new TypeError('offline'));
  from = one.seen.length;
  one.view.want('whale');
  const failed = await one.wait('failed', (s) => s.state === 'failed', from);
  window.fetch = real;
  await check('a failed load is reported', failed.error.message === 'offline');
  await check('a second want tries again', await one.show('whale') > 0);
  one.release();

  const late = mount();
  late.view.want('claude');
  late.view.dispose();
  const reports = late.seen.length;
  await sleep(1500);
  await check('silent after dispose during a load', late.seen.length === reports);
  const reused = mount(LAYOUTS.stage, late.canvas);
  await reused.show('claude');
  await sleep(300);
  await check('a canvas still in the page can be used again', painted(reused.canvas) > 0.9, `${(painted(reused.canvas) * 100).toFixed(0)} % painted`);
  reused.release();
  keep.picture = false;
}

async function leaks() {
  const one = mount();
  await one.show('claude');
  await sleep(2500);
  const rounds = [];
  for (let i = 0; i < 6; i++) {
    for (const id of ['astra', 'whale', 'claude']) {
      await one.show(id);
      await swapLength();
    }
    rounds.push({ objects: objects(one.canvas), heap: await heap() });
  }
  await say(`18 swaps, live graphics objects after each round of three: ${rounds.map((r) => JSON.stringify(r.objects)).join(' ')}`);
  await say(`18 swaps, JS heap MB after each round: ${rounds.map((r) => r.heap.toFixed(1)).join(' ')}`);
  await check('swapping does not pile up graphics objects', JSON.stringify(rounds.at(-1).objects) === JSON.stringify(rounds[1].objects));
  const canvas = one.canvas;
  one.view.dispose();
  await say(`live graphics objects after dispose: ${JSON.stringify(objects(canvas))}`);
  canvas.remove();

  const sentinel = document.createElement('canvas').getContext('webgl2');
  const heaps = [];
  const memory = [];
  let lost = 0;
  for (let i = 1; i <= 40; i++) {
    const view = mount();
    view.canvas.addEventListener('webglcontextlost', () => lost++);
    await view.show(IDS[i % 3]);
    await sleep(150);
    view.release();
    await sleep(100);
    if (i === 3 || i === 20 || i === 40) {
      await sleep(2000);
      heaps.push(await heap());
      memory.push(await browser());
    }
  }
  await check('40 mounts free their contexts', !sentinel.isContextLost(), `an older context ${sentinel.isContextLost() ? 'was thrown out' : 'survived'}; ${lost} closed on dispose`);
  await say(`JS heap after 3, 20 and 40 mounts: ${heaps.map((v) => v.toFixed(1)).join(' -> ')} MB; browser memory (all processes): ${memory.map((v) => v.toFixed(0)).join(' -> ')} MB`);
  await check('40 mounts do not grow the heap', heaps[2] - heaps[0] < 8);
}

main(async () => {
  try {
    await loading();
    await swapping();
    await frameTimes();
    await pacing();
    await behaviour();
    await leaks();
  } finally {
    await say(failures.length ? `failed: ${failures.join('; ')}` : 'all checks passed');
    await post('report.txt', `${lines.join('\n')}\n`);
  }
});
