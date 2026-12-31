import { describe, expect, it } from 'vitest';

import { createSerialQueue } from './serial-queue.js';

describe('a job given up while it waits for the engine', () => {
  it('ends at once, never runs and leaves its turn to the next one', async () => {
    const turn = createSerialQueue();
    const ran = [];
    let finish;
    const running = turn(() => new Promise((resolve) => { ran.push('running'); finish = resolve; }));
    const listener = new AbortController();
    const abandoned = turn(async () => ran.push('abandoned'), listener.signal);
    const next = turn(async () => ran.push('next'));

    listener.abort(new Error('the listener left'));
    await expect(abandoned).rejects.toThrow('the listener left');
    expect(ran).toEqual(['running']);

    finish();
    await Promise.all([running, next]);
    expect(ran).toEqual(['running', 'next']);
  });
});
