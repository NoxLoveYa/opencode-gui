import { onEachFrame } from '@/lib/timing/onEachFrame';
import type { SpokenClip } from '@/lib/voice/spokenClip';

import { captionWords, type CaptionWord } from './speechText';
import type { MascotBeat } from './types';
import { babbleMouth, letterMouth, levelMouth, mouthFrame, type MouthFrame } from './visemes';

const BETWEEN_BEATS_MS = 620;
const BETWEEN_VOICED_MS = 160;
const NEXT_ITEM_MS = 250;
const VOICE_START_LIMIT_MS = 30_000;
const VOICE_SLACK_MS = 15_000;
const QUIET_LEVEL = 0.02;
const HISTORY_LIMIT = 60;

export interface VoiceEvents {
    start: () => void;
    word: (charIndex: number, length: number) => void;
    clip: (clip: SpokenClip) => void;
    end: () => void;
    fail: () => void;
    interrupted: () => void;
}

export interface SpeechVoice {
    speak: (beat: MascotBeat, events: VoiceEvents) => (() => void) | null;
    busy: () => boolean;
    prepare?: (beat: MascotBeat) => (() => void) | void;
}

export interface SpeechAudio {
    level: () => number;
    otherSpeech: () => 'none' | 'level' | 'unmeasured';
}

interface SpeechPlayerOptions {
    frames?: (tick: () => boolean) => () => void;
    now?: () => number;
    audio?: SpeechAudio;
}

export interface SpeechSnapshot {
    beats: readonly MascotBeat[];
    index: number;
    beat: MascotBeat | null;
    words: readonly CaptionWord[];
    word: number;
    playing: boolean;
    paused: boolean;
}

const sameQueue = (left: readonly MascotBeat[], right: readonly MascotBeat[]) => left.length === right.length
    && left.every((beat, at) => beat.id === right[at].id && beat.boardId === right[at].boardId && beat.text === right[at].text);

const wordInClip = (words: readonly CaptionWord[], length: number, clip: SpokenClip): { word: number; ms: number } | null => {
    const first = words.findIndex((item) => item.start >= Math.round(clip.start * length));
    if (first < 0) return null;
    const after = words.findIndex((item) => item.start >= Math.round(clip.end * length));
    const last = (after < 0 ? words.length : after) - 1;
    if (last < first) return null;
    const total = words.slice(first, last + 1).reduce((sum, item) => sum + item.ms + item.pause, -words[last].pause);
    let left = clip.elapsed() / Math.max(1, clip.ms) * total;
    let word = first;
    while (word < last && left >= words[word].ms + words[word].pause) {
        left -= words[word].ms + words[word].pause;
        word += 1;
    }
    return { word, ms: left };
};

const SILENT: SpeechAudio = { level: () => 0, otherSpeech: () => 'none' };

export const createSpeechPlayer = ({
    frames = onEachFrame,
    now = () => performance.now(),
    audio = SILENT,
}: SpeechPlayerOptions = {}) => {
    let beats: MascotBeat[] = [];
    let index = -1;
    let words: CaptionWord[] = [];
    let word = 0;
    let playing = false;
    let paused = false;
    let voice: SpeechVoice | null = null;
    let voiceFailed = false;

    let voiced = false;
    let audible = false;
    let holding = false;
    let yielded = false;
    let resting = false;
    let boundaries = false;
    let clips: SpokenClip[] = [];
    let levelSeen = false;
    let clock = 0;
    let voicedFor = 0;
    let spokenMs = 0;
    let generation = 0;
    let silence: (() => void) | null = null;
    let stopFrames: (() => void) | null = null;
    let frameAt = 0;
    let mouthSeconds = 0;

    const said = new Set<string>();
    let loaded = new Map<string, MascotBeat>();
    const listeners = new Set<() => void>();
    let snapshot: SpeechSnapshot = { beats, index, beat: null, words, word, playing, paused };

    const emit = () => {
        snapshot = { beats, index, beat: beats[index] ?? null, words, word, playing, paused };
        for (const listener of listeners) listener();
    };

    const hush = () => {
        generation += 1;
        silence?.();
        silence = null;
        voiced = false;
        audible = false;
        holding = false;
    };

    const run = () => {
        if (stopFrames || !playing || paused) return;
        frameAt = now();
        stopFrames = frames(() => {
            const at = now();
            advance(at - frameAt);
            frameAt = at;
            if (playing && !paused) return true;
            stopFrames = null;
            return false;
        });
    };

    const show = (at: number) => {
        index = at;
        words = captionWords(beats[at]?.text ?? '');
        word = 0;
        clock = 0;
        voicedFor = 0;
        resting = false;
        boundaries = false;
        clips = [];
        levelSeen = false;
        spokenMs = words.reduce((total, item) => total + item.ms + item.pause, 0);
    };

    const following = () => {
        const current = beats[index];
        const unsaid = current && !loaded.has(current.id) ? beats.findIndex((beat) => !said.has(beat.id)) : -1;
        return unsaid > index ? unsaid : index + 1;
    };

    let prepared: { line: string; retire: (() => void) | void } | null = null;

    const retirePrepared = () => {
        prepared?.retire?.();
        prepared = null;
    };

    const lineOf = (beat: MascotBeat | undefined) => beat ? `${beat.id}\n${beat.text}` : '';

    const prepareNext = () => {
        const next = beats[following()];
        const line = lineOf(next);
        if (prepared && prepared.line !== line && prepared.line !== lineOf(beats[index])) retirePrepared();
        if (!audible || !next) return;
        if (prepared?.line !== line) retirePrepared();
        prepared = { line, retire: voice?.prepare?.(next) };
    };

    const speak = () => {
        hush();
        const beat = beats[index];
        if (!beat || !voice || voiceFailed) return;
        if (voice.busy()) {
            holding = true;
            return;
        }
        const own = generation;
        const current = () => own === generation;
        const stop = voice.speak(beat, {
            start: () => {
                if (!current()) return;
                audible = true;
                prepareNext();
            },
            word: (charIndex, length) => {
                if (!current() || length <= 0) return;
                const position = (charIndex / length) * beat.text.length;
                const next = Math.max(0, words.filter((item) => item.start <= position).length - 1);
                boundaries = true;
                if (next === word) return;
                word = next;
                clock = 0;
                emit();
            },
            clip: (clip) => {
                if (current()) clips.push(clip);
            },
            end: () => {
                if (!current()) return;
                silence = null;
                finishBeat();
            },
            fail: () => {
                if (!current()) return;
                silence = null;
                fallBack();
            },
            interrupted: () => {
                if (!current()) return;
                silence = null;
                hush();
                paused = true;
                yielded = true;
                emit();
            },
        });
        if (!current() || resting) return;
        silence = stop;
        voiced = stop !== null;
    };

    const fallBack = () => {
        hush();
        retirePrepared();
        voiceFailed = true;
        show(index);
        emit();
    };

    const go = (at: number) => {
        if (at < 0 || at >= beats.length) return;
        show(at);
        playing = true;
        paused = false;
        yielded = false;
        said.add(beats[at].id);
        speak();
        emit();
        run();
    };

    const finishBeat = () => {
        voiced = false;
        audible = false;
        word = words.length;
        clock = 0;
        resting = true;
        emit();
    };

    const settle = () => {
        hush();
        playing = false;
        paused = false;
        resting = false;
        yielded = false;
        word = words.length;
    };

    const advance = (ms: number) => {
        if (!playing || paused) return;
        const beat = beats[index];
        if (!beat) return;
        if (holding) {
            if (!voice?.busy()) speak();
            return;
        }
        if (resting) {
            clock += ms;
            const rest = voice && !voiceFailed ? BETWEEN_VOICED_MS : BETWEEN_BEATS_MS;
            const next = following();
            const item = beats[next]?.boardId;
            if (clock < rest + (item && item !== beat.boardId ? NEXT_ITEM_MS : 0)) return;
            resting = false;
            if (next < beats.length) {
                go(next);
                return;
            }
            playing = false;
            emit();
            return;
        }
        if (voiced) {
            voicedFor += ms;
            const limit = audible ? spokenMs * 3 + VOICE_SLACK_MS : VOICE_START_LIMIT_MS;
            if (voicedFor > limit) {
                fallBack();
                return;
            }
            if (!audible) return;
        }
        const heard = voiced && !boundaries ? clips.filter((clip) => clip.elapsed() >= 0).at(-1) : undefined;
        if (heard) {
            const position = wordInClip(words, beat.text.length, heard);
            if (!position) return;
            clock = position.ms;
            if (position.word <= word) return;
            word = position.word;
            emit();
            return;
        }
        const current = words[word];
        if (!current) return;
        clock += ms;
        if (voiced && (boundaries || clips.length > 0)) return;
        if (clock <= current.ms * (voiced ? 1.12 : 1) + current.pause) return;
        if (word < words.length - 1) {
            word += 1;
            clock = 0;
            emit();
        } else if (!voiced) {
            finishBeat();
        }
    };

    const load = (next: readonly MascotBeat[]) => {
        const before = beats;
        const incoming = new Map(next.map((beat) => [beat.id, beat]));
        loaded = incoming;
        const currentId = beats[index]?.id;
        const history = beats.filter((beat) => said.has(beat.id)).map((beat) => {
            const latest = incoming.get(beat.id);
            return latest && latest.boardId !== beat.boardId ? { ...beat, boardId: latest.boardId } : beat;
        });
        const pending: MascotBeat[] = [];
        let recalled = false;
        for (const beat of next) {
            if (said.has(beat.id)) continue;
            if (beat.recalled) {
                said.add(beat.id);
                history.push(beat);
                recalled = true;
            } else pending.push(beat);
        }
        const kept = history.slice(-HISTORY_LIMIT);
        const start = kept.length;
        beats = [...kept, ...pending];
        const at = beats.findIndex((beat) => beat.id === currentId);
        if (at >= 0) index = at;
        else if (recalled || beats.length === 0) {
            show(start - 1);
            word = words.length;
        }
        if (pending.length > 0 && (yielded || (!playing && !paused))) go(start);
        else if (!sameQueue(before, beats)) {
            prepareNext();
            emit();
        }
    };

    const external = (): MouthFrame => {
        const source = audio.otherSpeech();
        const level = source === 'level' ? audio.level() : 0;
        if (level > QUIET_LEVEL) return mouthFrame(levelMouth(level, mouthSeconds), true);
        if (source === 'unmeasured') return mouthFrame(babbleMouth(mouthSeconds), true);
        return mouthFrame({}, false);
    };

    return {
        load,
        advance,
        subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        getSnapshot: () => snapshot,
        setVoice: (next: SpeechVoice | null) => {
            if (next === voice) return;
            hush();
            retirePrepared();
            voice = next;
            voiceFailed = false;
            if (playing && !paused) {
                show(index);
                speak();
            }
            emit();
        },
        pause: () => {
            if (!playing || paused) return;
            paused = true;
            yielded = false;
            hush();
            emit();
        },
        resume: () => {
            if (!playing) {
                go(index);
                return;
            }
            if (!paused) return;
            if (voice && !voiceFailed) {
                go(index);
                return;
            }
            paused = false;
            emit();
            run();
        },
        skip: () => {
            if (index < beats.length - 1) {
                go(index + 1);
                return;
            }
            settle();
            emit();
        },
        back: () => {
            const early = word < 2 || !playing;
            go(early && index > 0 && playing ? index - 1 : index);
        },
        replay: (beatId: string) => go(beats.findIndex((beat) => beat.id === beatId)),
        reset: () => {
            settle();
            retirePrepared();
            stopFrames?.();
            stopFrames = null;
            beats = [];
            index = -1;
            words = [];
            word = 0;
            voiceFailed = false;
            said.clear();
            emit();
        },
        mouth: (dt: number): MouthFrame => {
            mouthSeconds += dt;
            if (!playing || paused || holding || resting) return external();
            if (voiced && !audible) return mouthFrame({}, false);
            const level = voiced ? audio.level() : 0;
            levelSeen ||= level > QUIET_LEVEL;
            if (voiced && levelSeen) return mouthFrame(levelMouth(level, mouthSeconds), true);
            const current = words[word];
            const beat = beats[index];
            if (!current || !beat) return mouthFrame({}, false);
            return mouthFrame(letterMouth(beat.text.slice(current.start, current.end), clock, current.ms), true);
        },
    };
};

export type SpeechPlayer = ReturnType<typeof createSpeechPlayer>;
