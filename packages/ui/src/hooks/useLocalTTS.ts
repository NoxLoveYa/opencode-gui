
import { useCallback, useEffect, useRef, useState } from 'react';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { languageVoiceRequest } from '@/lib/voice/languageVoices';
import type { ReadingPlayback } from '@/lib/voice/readingAudioFocus';
import { speechAudioContext, speechDestination } from '@/lib/voice/speechOutput';
import { chunkSpans, spokenClip, type ClipSpan, type SpokenClip } from '@/lib/voice/spokenClip';

export function localSpeechControls(config: { speechRate: number; speechPitch: number; speechVolume: number }) {
    return { speed: config.speechRate, pitch: config.speechPitch, volume: config.speechVolume };
}

export interface LocalTTSSpeakOptions {
    beforePlayback?: (playback: ReadingPlayback) => Promise<void>;
    model?: string;
    speakerId?: number;
    speed?: number;
    pitch?: number;
    volume?: number;
    language?: 'auto';
    onStart?: () => void;
    onClip?: (clip: SpokenClip) => void;
    onEnd?: () => void;
    onError?: (error: string) => void;
}

export interface LocalTTSPrepareOptions extends LocalTTSSpeakOptions {
    signal?: AbortSignal;
}

export interface UseLocalTTSReturn {
    isPlaying: boolean;
    error: string | null;
    speak: (text: string, options?: LocalTTSSpeakOptions) => Promise<void>;
    prepare: (text: string, options?: LocalTTSPrepareOptions) => void;
    stop: () => void;
    unlockAudio: () => void;
}

const MIN_CHUNK_CHARS = 60;
const MAX_CHUNK_CHARS = 400;
const LANGUAGE_SAMPLE_CHARS = 2000;

function splitTextForSynthesis(text: string): string[] {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) {
        return [];
    }

    const sentences = normalized.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? [normalized];

    const chunks: string[] = [];
    let current = '';
    for (const sentence of sentences) {
        for (let offset = 0; offset < sentence.length; offset += MAX_CHUNK_CHARS) {
            const piece = sentence.slice(offset, offset + MAX_CHUNK_CHARS);
            if (current && current.length + piece.length > MAX_CHUNK_CHARS) {
                chunks.push(current.trim());
                current = '';
            }
            current += piece;
            if (current.length >= MIN_CHUNK_CHARS && /[.!?…]["')\]]*\s*$/.test(current)) {
                chunks.push(current.trim());
                current = '';
            }
        }
    }
    if (current.trim()) {
        chunks.push(current.trim());
    }

    if (chunks.length > 0 && chunks[0].length > 120) {
        const first = chunks[0];
        const clauseBreak = /[,;:]\s/g;
        let bestBreak = -1;
        let match: RegExpExecArray | null;
        while ((match = clauseBreak.exec(first)) !== null) {
            const end = match.index + 1;
            if (end < 40) {
                continue;
            }
            if (end > 160) {
                break;
            }
            bestBreak = end;
            break;
        }
        if (bestBreak > 0) {
            const head = first.slice(0, bestBreak).trim();
            const tail = first.slice(bestBreak).trim();
            chunks.splice(0, 1, head, tail);
        }
    }

    return chunks;
}

interface PlaybackSession {
    cancelled: boolean;
    abort: AbortController;
}

interface PreparedAudio {
    body: string;
    audio: Promise<ArrayBuffer>;
    abort: AbortController;
}

const synthesisBody = (chunk: string, text: string, options?: LocalTTSSpeakOptions): string => JSON.stringify({
    text: chunk,
    model: options?.model,
    ...(typeof options?.speakerId === 'number' ? { speakerId: options.speakerId } : {}),
    speed: options?.speed,
    pitch: options?.pitch,
    language: options?.language,
    languageSample: options?.language === 'auto' ? text.slice(0, LANGUAGE_SAMPLE_CHARS) : undefined,
    ...languageVoiceRequest('local', options?.language),
});

const synthesize = async (body: string, signal?: AbortSignal): Promise<ArrayBuffer> => {
    const response = await runtimeFetch('/api/dictation/tts/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal,
    });
    if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
        throw new Error(errorData.error || `HTTP ${response.status}`);
    }
    return (await response.blob()).arrayBuffer();
};

export function useLocalTTS(): UseLocalTTSReturn {
    const [isPlaying, setIsPlaying] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
    const sessionRef = useRef<PlaybackSession | null>(null);
    const preparedRef = useRef<PreparedAudio | null>(null);

    const discardPrepared = useCallback(() => {
        preparedRef.current?.abort.abort();
        preparedRef.current = null;
    }, []);

    const prepare = useCallback((text: string, options?: LocalTTSPrepareOptions) => {
        const [first] = splitTextForSynthesis(text);
        if (!first || options?.signal?.aborted) return;
        const body = synthesisBody(first, text, options);
        let prepared = preparedRef.current;
        if (prepared?.body !== body) {
            discardPrepared();
            const abort = new AbortController();
            prepared = { body, audio: synthesize(body, abort.signal), abort };
            void prepared.audio.catch(() => {});
            preparedRef.current = prepared;
        }
        const own = prepared;
        options?.signal?.addEventListener('abort', () => {
            if (preparedRef.current === own) discardPrepared();
        }, { once: true });
    }, [discardPrepared]);

    const unlockAudio = useCallback(() => {
        try {
            const ctx = speechAudioContext();
            if (ctx.state === 'running') return;
            void ctx.resume().catch(() => {});
            const buffer = ctx.createBuffer(1, 1, 22050);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(ctx.destination);
            source.start(0);
        } catch {
            // Unlocking is best-effort.
        }
    }, []);

    const stop = useCallback(() => {
        const session = sessionRef.current;
        if (session) {
            session.cancelled = true;
            session.abort.abort();
            sessionRef.current = null;
        }
        if (audioSourceRef.current) {
            try {
                audioSourceRef.current.onended = null;
                audioSourceRef.current.stop();
            } catch {
                // Already stopped
            }
            audioSourceRef.current = null;
        }
        setIsPlaying(false);
    }, []);

    const speak = useCallback(async (text: string, options?: LocalTTSSpeakOptions): Promise<void> => {
        stop();

        const chunks = splitTextForSynthesis(text);
        if (chunks.length === 0) {
            setError('No text to speak');
            options?.onError?.('No text to speak');
            return;
        }

        setError(null);

        const session: PlaybackSession = { cancelled: false, abort: new AbortController() };
        sessionRef.current = session;

        const fetchChunk = (chunk: string): Promise<ArrayBuffer> => {
            const body = synthesisBody(chunk, text, options);
            const ready = preparedRef.current;
            if (ready?.body !== body) return synthesize(body, session.abort.signal);
            preparedRef.current = null;
            session.abort.signal.addEventListener('abort', () => ready.abort.abort(), { once: true });
            return ready.audio.catch((error) => {
                if (session.abort.signal.aborted) throw error;
                return synthesize(body, session.abort.signal);
            });
        };

        const playBuffer = async (arrayBuffer: ArrayBuffer, span: ClipSpan): Promise<void> => {
            const ctx = speechAudioContext();
            if (ctx.state === 'suspended') {
                await ctx.resume();
            }
            const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
            if (session.cancelled) {
                return;
            }
            await options?.beforePlayback?.({ pause: () => ctx.suspend(), resume: () => ctx.resume() });
            if (session.cancelled) return;
            await new Promise<void>((resolve) => {
                const source = ctx.createBufferSource();
                source.buffer = audioBuffer;
                const gain = ctx.createGain();
                gain.gain.value = options?.volume ?? 1;
                source.connect(gain);
                gain.connect(speechDestination(ctx));
                audioSourceRef.current = source;
                source.onended = () => {
                    if (audioSourceRef.current === source) {
                        audioSourceRef.current = null;
                    }
                    resolve();
                };
                source.start(0);
                options?.onClip?.(spokenClip(ctx, audioBuffer, span, ctx.currentTime));
            });
        };

        try {
            setIsPlaying(true);
            options?.onStart?.();

            const spans = chunkSpans(chunks);
            let nextFetch: Promise<ArrayBuffer> = fetchChunk(chunks[0]);
            for (let i = 0; i < chunks.length; i += 1) {
                const buffer = await nextFetch;
                if (session.cancelled) {
                    return;
                }
                if (i + 1 < chunks.length) {
                    nextFetch = fetchChunk(chunks[i + 1]);
                    void nextFetch.catch(() => {});
                }
                await playBuffer(buffer, spans[i]);
                if (session.cancelled) {
                    return;
                }
            }

            setIsPlaying(false);
            options?.onEnd?.();
        } catch (err) {
            if ((err as Error).name === 'AbortError' || session.cancelled) {
                return;
            }
            const errorMsg = err instanceof Error ? err.message : 'Failed to speak';
            setError(errorMsg);
            options?.onError?.(errorMsg);
            setIsPlaying(false);
        } finally {
            if (sessionRef.current === session) {
                sessionRef.current = null;
            }
        }
    }, [stop]);

    useEffect(() => {
        return () => {
            stop();
            discardPrepared();
        };
    }, [stop, discardPrepared]);

    return {
        isPlaying,
        error,
        speak,
        prepare,
        stop,
        unlockAudio,
    };
}
