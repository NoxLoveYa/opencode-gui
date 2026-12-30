import { expect, test } from 'bun:test';
import { ACTS, FACES, type Act, type Visemes } from './acts';
import { createFace } from './face';

const FRAME = 1 / 60;

// The whole test lasts under the 1.5 s before the first blink, so no random blink reaches it.
test('a face crosses into the next one, and speech takes over only its mouth', () => {
  const shown = new Map<string, number>();
  const face = createFace({
    blinks: Object.fromEntries(FACES.map((name) => [name, 1])),
    setExpression: (name: string, weight: number) => shown.set(name, weight),
  });
  const wear = (act: 'idle' | 'worry', frames: number, mouth: Visemes = {}) => {
    const pose: Act = ACTS[act];
    for (let i = 0; i < frames; i++) face.update(FRAME, { act, since: 2, pose, look: 'reader', mouth });
  };
  const at = (name: string) => shown.get(name) ?? 0;
  const smile = ACTS.idle.face['relaxed:mouth'];
  const frown = ACTS.worry.face['sad:mouth'];

  wear('idle', 1);
  expect(at('relaxed:mouth')).toBeCloseTo(smile);

  wear('worry', 1);
  for (const [name, from, to] of [['relaxed:mouth', smile, 0], ['sad:mouth', 0, frown]] as const) {
    expect(at(name)).toBeGreaterThan(Math.min(from, to));
    expect(at(name)).toBeLessThan(Math.max(from, to));
  }
  wear('worry', 35);
  expect(at('sad:mouth')).toBeGreaterThan(0.99 * frown);
  expect(at('relaxed:mouth')).toBeLessThan(0.01);

  wear('worry', 20, { aa: 1 });
  expect(at('aa')).toBeGreaterThan(0.99);
  expect(at('sad:mouth')).toBeLessThan(0.01);
  expect(at('sad:brows')).toBeGreaterThan(0.99);

  wear('worry', 20);
  expect(at('sad:mouth')).toBeGreaterThan(0.99 * frown);
});
