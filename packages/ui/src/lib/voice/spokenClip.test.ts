import { describe, expect, test } from 'bun:test';

import { chunkSpans, spokenClip } from './spokenClip';

const audio = (samples: number[]) => {
    // SAFETY: spokenClip reads only the length, the rate and the first channel.
    return { sampleRate: 10, duration: samples.length / 10, getChannelData: () => Float32Array.from(samples) } as unknown as AudioBuffer;
};
// SAFETY: spokenClip reads only the clock and the output latency.
const at = (currentTime: number, outputLatency?: number) => ({ currentTime, outputLatency }) as unknown as AudioContext;

describe('the clip a caption follows', () => {
    test('counts from the first sound to the last one, at the speed it is played', () => {
        const quietEnds = audio([0, 0, 0.5, 0.2, 0, 0.4, 0, 0, 0, 0]);
        const clip = spokenClip(at(1.2), quietEnds, { start: 0, end: 1 }, 1);
        expect(clip.ms).toBeCloseTo(300);
        expect(clip.elapsed()).toBeCloseTo(0);
        expect(spokenClip(at(1.2), quietEnds, { start: 0, end: 1 }, 1, 2).ms).toBeCloseTo(150);
        expect(spokenClip(at(1.5, 0.1), quietEnds, { start: 0, end: 1 }, 1).elapsed()).toBeCloseTo(200);
    });

    test('a silent clip lasts as long as it plays', () => {
        expect(spokenClip(at(0), audio([0, 0, 0, 0]), { start: 0, end: 1 }, 0).ms).toBeCloseTo(400);
    });

    test('chunks share the text by their length', () => {
        expect(chunkSpans(['aa', 'bbbbbb'])).toEqual([{ start: 0, end: 0.25 }, { start: 0.25, end: 1 }]);
    });
});
