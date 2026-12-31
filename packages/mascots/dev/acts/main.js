import { steady } from '../shared/clock';
import { difference } from '../compare/diff';
import { createSubject } from './subjects';
import { BOARDS, copy, IDS, LAYOUTS, main, post, sheet } from '../shared/page';

const ACTS = ['idle', 'wait', 'hello', 'listen', 'think', 'work', 'talk', 'talkBoth', 'explain', 'heart', 'present', 'ask', 'worry', 'happy'];
const MOODS = ['idle', 'thinking', 'working', 'asking', 'permission', 'error', 'answering', 'done'];
const MOUTH = { visemes: { oh: 0.8 }, talking: true };

async function pictures(kind, id, layout, list, apply) {
  const subject = createSubject(kind, { ...LAYOUTS[layout], board: BOARDS[layout] });
  steady(false);
  await subject.arrive(id);
  steady(true);
  const out = [];
  for (const name of list) {
    apply(subject, name);
    subject.pump(100, name === 'talk' || name === 'talkBoth' || name === 'explain' ? MOUTH : undefined);
    out.push(copy(subject.canvas));
  }
  subject.release();
  return out;
}

const shrink = (source, k) => {
  const picture = document.createElement('canvas');
  picture.width = Math.round((source.clientWidth || source.width) * k);
  picture.height = Math.round((source.clientHeight || source.height) * k);
  picture.getContext('2d').drawImage(source, 0, 0, picture.width, picture.height);
  return picture;
};

async function swaps(kind, layout) {
  const subject = createSubject(kind, { ...LAYOUTS[layout], board: BOARDS[layout] });
  await subject.arrive('claude');
  subject.pump(150);
  const rows = [];
  for (const id of ['astra', 'whale', 'claude']) {
    await subject.swap(id);
    const row = [];
    for (let i = 1; i <= 10; i++) {
      subject.pump(9);
      row.push({ label: `${id} ${(i * 0.15).toFixed(2)} s`, picture: shrink(subject.canvas, layout === 'stage' ? 0.3 : 0.45) });
    }
    rows.push(row);
    subject.pump(150);
  }
  subject.release();
  return rows;
}

async function board(name, id, layout, list, apply, k, report) {
  const theirs = await pictures('mockup', id, layout, list, apply);
  const mine = await pictures('package', id, layout, list, apply);
  const cells = list.map((entry, i) => {
    const { mean, off } = difference(theirs[i], mine[i]);
    report.push(`${name} ${id} ${entry}: mean difference ${mean.toFixed(3)} of 255, ${off.toFixed(3)} % off by more than 16`);
    return [{ label: `${entry}: mockup`, picture: shrink(theirs[i], k) }, { label: 'package', picture: shrink(mine[i], k) }];
  });
  const rows = [];
  for (let i = 0; i < cells.length; i += 2) rows.push(cells.slice(i, i + 2).flat());
  await sheet(`${name}-${id}.png`, rows);
}

main(async () => {
  const report = [];
  const play = (subject, name) => subject.act(name);
  for (const id of IDS) {
    await board('acts', id, 'stage', ACTS, play, 0.35, report);
    await board('companion', id, 'companion', ACTS, play, 0.7, report);
    await board('bust', id, 'bust', ACTS, play, 1, report);
    await post('log', `acts of ${id} drawn`);
  }
  await board('moods', 'claude', 'stage', MOODS, (subject, name) => subject.mood(name), 0.35, report);
  for (const kind of ['mockup', 'package']) {
    for (const layout of ['stage', 'companion']) await sheet(`swap-${layout}-${kind}.png`, await swaps(kind, layout));
  }
  await post('acts.txt', `${report.join('\n')}\n`);
  for (const group of ['acts', 'companion', 'bust', 'moods']) {
    const worst = report.filter((line) => line.startsWith(group)).map((line) => ({ line, mean: Number(line.split('mean difference ')[1].split(' ')[0]) }));
    worst.sort((a, b) => b.mean - a.mean);
    await post('log', `${group}: ${worst.length} poses, worst ${worst.slice(0, 3).map((w) => w.line).join(' | ')}`);
  }
});
