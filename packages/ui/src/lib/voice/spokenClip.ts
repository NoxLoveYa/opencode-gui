const SILENCE = 0.01;

export interface ClipSpan {
    start: number;
    end: number;
}

export interface SpokenClip extends ClipSpan {
    ms: number;
    elapsed: () => number;
}

const audibleSeconds = (audio: AudioBuffer) => {
    const samples = audio.getChannelData(0);
    let first = 0;
    let last = samples.length - 1;
    while (first < last && Math.abs(samples[first]) < SILENCE) first += 1;
    while (last > first && Math.abs(samples[last]) < SILENCE) last -= 1;
    return first < last
        ? { from: first / audio.sampleRate, to: last / audio.sampleRate }
        : { from: 0, to: audio.duration };
};

export const chunkSpans = (chunks: readonly string[]): ClipSpan[] => {
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0) || 1;
    let read = 0;
    return chunks.map((chunk) => {
        const start = read / total;
        read += chunk.length;
        return { start, end: read / total };
    });
};

export const spokenClip = (ctx: AudioContext, audio: AudioBuffer, span: ClipSpan, startAt: number, rate = 1): SpokenClip => {
    const { from, to } = audibleSeconds(audio);
    const heardAt = startAt + from / rate;
    return {
        ...span,
        ms: ((to - from) / rate) * 1000,
        elapsed: () => (ctx.currentTime - (ctx.outputLatency || 0) - heardAt) * 1000,
    };
};
