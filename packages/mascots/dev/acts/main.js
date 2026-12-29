import { steady } from '../compare/clock';
import { difference } from '../compare/diff';
import { createSubject } from '../compare/subjects';
import { BOARDS, copy, IDS, LAYOUTS, main, post, sheet } from '../shared/page';

const ACTS = ['idle', 'wait', 'hello', 'listen', 'think', 'work', 'talk', 'talkBoth', 'explain', 'heart', 'present', 'ask', 'worry', 'happy'];
const MOODS = ['idle', 'thinking', 'working', 'asking', 'permission', 'error', 'answering', 'done'];
const MOUTH = { 'shapes': { oh: 0.8 }, talking: true };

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
  picture.width = Math.round(source.width * k);
  picture.height = Math.round(source.height * k);
  picture.getContext('2d').drawImage(source, 0, 0, picture.width, picture.height);
  return picture;
};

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
    await board('faces', id, 'bust', ACTS, play, 1, report);
    await post('log', `acts of ${id} drawn`);
  }
  await board('moods', 'claude', 'stage', MOODS, (subject, name) => subject.mood(name), 0.35, report);
  await post('acts.txt', `${report.join('\n')}\n`);
  for (const group of ['acts', 'faces', 'moods']) {
    const worst = report.filter((line) => line.startsWith(group)).map((line) => ({ line, mean: Number(line.split('mean difference ')[1].split(' ')[0]) }));
    worst.sort((a, b) => b.mean - a.mean);
    await post('log', `${group}: ${worst.length} poses, worst ${worst.slice(0, 3).map((w) => w.line).join(' | ')}`);
  }
});
