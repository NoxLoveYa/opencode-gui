let context: AudioContext | null = null;
let analyser: AnalyserNode | null = null;
let samples: Float32Array<ArrayBuffer> | null = null;

export const speechAudioContext = (): AudioContext => {
    if (!context) {
        // SAFETY: webkitAudioContext is the same constructor under Safari's older name.
        const legacy = window as unknown as { webkitAudioContext: typeof AudioContext };
        context = new (window.AudioContext || legacy.webkitAudioContext)();
    }
    return context;
};

const tapOf = (ctx: AudioContext): AnalyserNode | null => {
    if (!('createAnalyser' in ctx)) return null;
    if (analyser?.context === ctx) return analyser;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.connect(ctx.destination);
    samples = new Float32Array(analyser.fftSize);
    return analyser;
};

export const speechDestination = (ctx: AudioContext): AudioNode => tapOf(ctx) ?? ctx.destination;

export const speechLevel = (): number => {
    if (!analyser || !samples) return 0;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    return Math.min(1, Math.sqrt(sum / samples.length) * 4);
};

export const unlockSpeechAudio = (): void => {
    try {
        const ctx = speechAudioContext();
        void ctx.resume().catch((error) => console.warn('[speechOutput] Resume failed:', error));
        const source = ctx.createBufferSource();
        source.buffer = ctx.createBuffer(1, 1, 22050);
        source.connect(ctx.destination);
        source.start(0);
    } catch (error) {
        console.warn('[speechOutput] Unlock failed:', error);
    }
    if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
};
