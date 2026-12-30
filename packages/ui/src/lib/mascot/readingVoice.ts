import type { PlayMessageTTSOptions } from '@/hooks/useMessageTTS';
import { activeReadingKey, onReadingChange, stopReadingUnderKey } from '@/lib/voice/activeReading';
import { speechLevel } from '@/lib/voice/speechOutput';

import type { SpeechAudio, SpeechVoice } from './speechPlayer';

const KEY_PREFIX = 'mascot:';

const otherReading = (): boolean => {
    const key = activeReadingKey();
    return key !== undefined && !key.startsWith(KEY_PREFIX);
};

export const readingAudio: SpeechAudio = {
    level: speechLevel,
    otherSpeech: () => {
        if (!otherReading()) return 'none';
        return 'speechSynthesis' in window && window.speechSynthesis.speaking ? 'unmeasured' : 'level';
    },
};

type PlayReading = (key: string, text: string, options?: PlayMessageTTSOptions, onStart?: () => void) => Promise<void>;

export const createReadingVoice = (play: PlayReading, reportFailure: (error: string) => void): SpeechVoice => ({
    busy: otherReading,
    prepare: (beat) => {
        const retired = new AbortController();
        void play(`${KEY_PREFIX}${beat.id}`, beat.text, { summarize: false, prepareOnly: true, signal: retired.signal });
        return () => retired.abort();
    },
    speak: (beat, events) => {
        const key = `${KEY_PREFIX}${beat.id}`;
        let settled = false;
        let unwatch: (() => void) | undefined;
        const settle = () => {
            settled = true;
            unwatch?.();
        };
        const watch = () => {
            if (settled) return;
            unwatch = onReadingChange(() => {
                if (activeReadingKey() === key) return;
                settle();
                events.interrupted();
            });
        };
        void play(key, beat.text, {
            summarize: false,
            onStart: events.start,
            onWord: events.word,
            onClip: events.clip,
            onEnd: () => {
                settle();
                events.end();
            },
            onError: (error) => {
                settle();
                reportFailure(error);
                events.fail();
            },
        }, watch);
        return () => {
            settle();
            stopReadingUnderKey(key);
        };
    },
});
