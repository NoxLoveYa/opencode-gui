import { createView } from '@mockup/src/scene/view.js';
import { createMascotView } from '../../src/index';
import { canvasFor, until } from '../shared/page';
import { pump, restart } from '../shared/clock';

const QUIET = { visemes: {}, talking: false };

export function createSubject(kind, layout, { moves = () => true, step } = {}) {
  const canvas = canvasFor(layout);
  let said = QUIET;
  let shown = null;

  if (kind === 'mockup') {
    const view = createView(canvas, { moves, onError: (error) => { throw error; } });
    return {
      canvas,
      async arrive(id) {
        view.setLayout(layout);
        view.want(id);
        await until(`the mockup's ${id}`, () => view.mascot === id);
        restart(step);
      },
      async swap(id) {
        view.want(id);
        await until(`the mockup's ${id}`, () => view.mascot === id);
      },
      act: (name) => view.act(name),
      mood: (name) => view.mood(name),
      pump(frames, mouth = QUIET) {
        pump(frames, () => view.speak(mouth.visemes, mouth.talking));
      },
      release() {
        view.setLayout({ ...layout, kind: 'off' });
        view.renderer.dispose();
        view.renderer.forceContextLoss();
        canvas.remove();
      },
    };
  }

  const view = createMascotView(canvas, {
    moves,
    mouth: () => said,
    onStatus: (status) => {
      if (status.state === 'failed') throw status.error;
      if (status.state === 'shown') shown = status.id;
    },
  });
  return {
    canvas,
    view,
    async arrive(id) {
      view.setLayout(layout);
      view.want(id);
      pump(1);
      await until(id, () => shown === id);
      restart(step);
    },
    async swap(id) {
      view.want(id);
      await until(id, () => shown === id);
    },
    act: (name) => view.act(name),
    mood: (name) => view.mood(name),
    pump(frames, mouth = QUIET) {
      said = mouth;
      pump(frames);
    },
    release() {
      view.dispose();
      canvas.remove();
    },
  };
}
