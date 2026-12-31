import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

const sent = [];
let engineProcess;
vi.mock('node:child_process', () => ({
  spawn: () => {
    engineProcess = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { write: (line) => sent.push(JSON.parse(line)[0]) }),
      stdout: new PassThrough(),
      kill: () => {},
    });
    return engineProcess;
  },
}));

const { createSpeechEngine } = await import('./holos.js');

const answer = () => engineProcess.stdout.write(`${Buffer.alloc(64).toString('base64')}\n`);

describe('speech given up while it waits for the engine', () => {
  it('frees its place in the eight requests at once, while the one in the engine is still being synthesized', async () => {
    const engine = createSpeechEngine('/engine', 'python', 'onnx');
    const running = engine.synthesize('running');
    const listener = new AbortController();
    const waiting = Array.from({ length: 7 }, (_, at) => engine.synthesize(`left ${at}`, 0, 1, 1, undefined, listener.signal));
    const left = Promise.allSettled(waiting);
    await expect(engine.synthesize('ninth')).rejects.toThrow('busy');

    listener.abort();
    expect((await left).map((result) => result.status)).toEqual(Array(7).fill('rejected'));
    const after = Array.from({ length: 7 }, (_, at) => engine.synthesize(`new ${at}`));
    await expect(engine.synthesize('ninth again')).rejects.toThrow('busy');

    for (let at = 0; at < 8; at += 1) {
      await vi.waitFor(() => expect(sent).toHaveLength(at + 1));
      answer();
    }
    await Promise.all([running, ...after]);
    expect(sent).toEqual(['running', ...Array.from({ length: 7 }, (_, at) => `new ${at}`)]);
    engine.close();
  });
});
