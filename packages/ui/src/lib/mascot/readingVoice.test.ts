import { afterEach, describe, expect, test } from 'bun:test';

import { activeReadingKey, startReading, stopActiveReading } from '@/lib/voice/activeReading';

import { createReadingVoice } from './readingVoice';

const voice = createReadingVoice(async (key, _text, _options, onStart) => {
    startReading(key, () => undefined);
    onStart?.();
}, () => undefined);

const speak = () => {
    let interrupted = 0;
    const stop = voice.speak({ id: 'a', messageId: 'msg', text: 'Hello.', act: 'talk' }, {
        start: () => undefined,
        word: () => undefined,
        clip: () => undefined,
        end: () => undefined,
        fail: () => undefined,
        interrupted: () => { interrupted += 1; },
    });
    return { stop, interrupted: () => interrupted };
};

afterEach(stopActiveReading);

describe('her voice beside read-aloud', () => {
    test('steps aside when a message is read, and leaves that reading running', () => {
        const hers = speak();
        startReading('msg_other', () => undefined);
        expect(hers.interrupted()).toBe(1);
        expect(voice.busy()).toBe(true);
        hers.stop?.();
        expect(activeReadingKey()).toBe('msg_other');
    });

    test('stops her own reading without counting it as an interruption', () => {
        const hers = speak();
        hers.stop?.();
        expect(activeReadingKey()).toBeUndefined();
        expect(hers.interrupted()).toBe(0);
    });
});
