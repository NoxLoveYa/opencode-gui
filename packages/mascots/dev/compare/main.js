import './clock';
import { BOARDS, copy, IDS, LAYOUTS, main, post, sheet } from '../shared/page';
import { difference } from './diff';
import { createSubject } from './subjects';

const TALK = { 'shapes': { aa: 0.7, ih: 0.1 }, talking: true };
const POSES = [
  { name: 'idle', act: 'idle', frames: 180 },
  { name: 'talking', act: 'talk', frames: 90, mouth: TALK, mood: 'answering' },
  { name: 'presenting', act: 'present', frames: 120, mouth: TALK },
];

async function poses(kind, id, layout, options) {
  const subject = createSubject(kind, { ...LAYOUTS[layout], board: BOARDS[layout] }, options);
  await subject.arrive(id);
  const pictures = [];
  for (const pose of POSES) {
    subject.act(pose.act);
    subject.mood(pose.mood ?? 'idle');
    subject.pump(pose.frames, pose.mouth);
    pictures.push(copy(subject.canvas));
  }
  subject.release();
  return pictures;
}

async function swaps(kind) {
  const subject = createSubject(kind, LAYOUTS.stage);
  await subject.arrive('claude');
  subject.pump(150);
  await subject.swap('astra');
  const pictures = [];
  for (let i = 0; i < 10; i++) {
    subject.pump(9);
    pictures.push(copy(subject.canvas));
  }
  subject.release();
  return pictures;
}

const small = (source, k) => {
  const picture = document.createElement('canvas');
  picture.width = Math.round(source.width * k);
  picture.height = Math.round(source.height * k);
  picture.getContext('2d').drawImage(source, 0, 0, picture.width, picture.height);
  return picture;
};

main(async () => {
  const report = [];
  for (const layout of Object.keys(LAYOUTS)) {
    const rows = [];
    for (const id of IDS) {
      const theirs = await poses('mockup', id, layout);
      const mine = await poses('package', id, layout);
      const again = await poses('mockup', id, layout, { step: 1000 / 59.9 });
      POSES.forEach((pose, i) => {
        const { picture, mean, off } = difference(theirs[i], mine[i]);
        const noise = difference(theirs[i], again[i]);
        report.push(`${layout} ${id} ${pose.name}: mean difference ${mean.toFixed(3)} of 255, ${off.toFixed(3)} % of pixels off by more than 16; the mockup against itself at 59.9 fps: ${noise.mean.toFixed(3)}, ${noise.off.toFixed(3)} %`);
        const k = layout === 'stage' ? 0.5 : 1;
        rows.push([
          { label: `${id} ${pose.name}: mockup`, picture: small(theirs[i], k) },
          { label: 'package', picture: small(mine[i], k) },
          { label: 'difference x8', picture: small(picture, k) },
        ]);
      });
      await post('log', report.slice(-3).join('\n'));
    }
    await sheet(`${layout}.png`, rows);
  }
  const stills = [];
  for (const id of IDS) {
    const options = { moves: () => false };
    const theirs = (await poses('mockup', id, 'stage', options))[0];
    const mine = (await poses('package', id, 'stage', options))[0];
    const { picture, mean, off } = difference(theirs, mine);
    report.push(`still ${id}: mean difference ${mean.toFixed(3)} of 255, ${off.toFixed(3)} % of pixels off by more than 16`);
    await post('log', report.at(-1));
    stills.push([{ label: `${id} still: mockup`, picture: theirs }, { label: 'package', picture: mine }, { label: 'difference x8', picture }]);
  }
  await sheet('still.png', stills);
  for (const kind of ['mockup', 'package']) {
    const frames = await swaps(kind);
    const cells = frames.map((picture, i) => ({ label: `${((i + 1) * 0.15).toFixed(2)} s`, picture: small(picture, 0.3) }));
    await sheet(`swap-${kind}.png`, [cells.slice(0, 5), cells.slice(5)]);
  }
  await post('report.txt', `${report.join('\n')}\n`);
});
