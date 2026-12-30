import { describe, expect, test } from 'bun:test';

import { createSpeechPlayer, type SpeechVoice, type VoiceEvents } from './speechPlayer';
import type { MascotBeat } from './types';

const beat = (id: string, textValue = `Sentence ${id}.`): MascotBeat => ({ id, messageId: 'msg', text: textValue, act: 'talk' });

const createPlayer = () => {
    const player = createSpeechPlayer({ frames: () => () => undefined, now: () => 0 });
    const run = (ms: number) => {
        for (let passed = 0; passed < ms; passed += 50) player.advance(50);
    };
    const now = () => player.getSnapshot().beat?.id;
    return { player, run, now };
};

const fakeVoice = () => {
    const spoken: string[] = [];
    let events: VoiceEvents | undefined;
    let stopped = 0;
    const voice: SpeechVoice = {
        busy: () => false,
        speak: (next, handlers) => {
            spoken.push(next.id);
            events = handlers;
            return () => { stopped += 1; };
        },
    };
    return { voice, spoken, stopped: () => stopped, events: () => events };
};

describe('speech queue', () => {
    test('reads beats in order and then rests on the last one', () => {
        const { player, run, now } = createPlayer();
        player.load([beat('a'), beat('b')]);
        expect(now()).toBe('a');
        run(20_000);
        expect(now()).toBe('b');
        expect(player.getSnapshot()).toMatchObject({ playing: false, word: player.getSnapshot().words.length });
    });

    test('finishes the current sentence but drops lines that newer ones replaced', () => {
        const { player, run, now } = createPlayer();
        player.load([beat('a'), beat('old')]);
        player.load([beat('new')]);
        expect(now()).toBe('a');
        run(3_000);
        expect(now()).toBe('new');
    });

    test('goes from a replayed older line straight to what is new', () => {
        const { player, run, now } = createPlayer();
        player.load([beat('a'), beat('b')]);
        run(20_000);
        player.replay('a');
        player.load([beat('new')]);
        expect(now()).toBe('a');
        run(3_000);
        expect(now()).toBe('new');
    });

    test('does not say a beat again when the same scene is loaded again', () => {
        const { player, run } = createPlayer();
        player.load([beat('a')]);
        run(10_000);
        player.load([beat('a')]);
        expect(player.getSnapshot()).toMatchObject({ playing: false });
        expect(player.getSnapshot().beats).toHaveLength(1);
    });

    test('keeps recalled beats quiet but replayable', () => {
        const { player, now } = createPlayer();
        player.load([{ ...beat('a'), recalled: true }, { ...beat('b'), recalled: true }]);
        expect(player.getSnapshot()).toMatchObject({ playing: false, beat: { id: 'b' } });
        player.replay('a');
        expect(player.getSnapshot().playing).toBe(true);
        expect(now()).toBe('a');
    });

    test('holds while paused and goes back and on by hand', () => {
        const { player, run, now } = createPlayer();
        player.load([beat('a'), beat('b')]);
        player.pause();
        run(20_000);
        expect(now()).toBe('a');
        player.resume();
        player.skip();
        expect(now()).toBe('b');
        player.back();
        expect(now()).toBe('a');
    });
});

describe('speech with a voice', () => {
    test('waits for the audio to end before the next beat', () => {
        const { player, run, now } = createPlayer();
        const { voice, spoken, events } = fakeVoice();
        player.setVoice(voice);
        player.load([beat('a'), beat('b')]);
        events()?.start();
        run(5_000);
        expect(now()).toBe('a');
        events()?.end();
        run(1_000);
        expect(spoken).toEqual(['a', 'b']);
    });

    test('marks the words by the sound that is heard, over several clips and the wait between them', () => {
        const { player, run } = createPlayer();
        const { voice, events } = fakeVoice();
        const words = () => player.getSnapshot().word;
        player.setVoice(voice);
        player.load([beat('a', 'aaaa bbbb cccc dddd eeee ffff')]);
        const heard = { first: 0, second: -1 };
        events()?.start();
        events()?.clip({ start: 0, end: 0.5, ms: 9_000, elapsed: () => heard.first });
        run(5_000);
        expect(words()).toBe(0);
        heard.first = 4_500;
        run(50);
        expect(words()).toBe(1);
        heard.first = 20_000;
        run(5_000);
        expect(words()).toBe(2);
        events()?.clip({ start: 0.5, end: 1, ms: 300, elapsed: () => heard.second });
        run(5_000);
        expect(words()).toBe(2);
        heard.second = 290;
        run(50);
        expect(words()).toBe(5);
    });

    test('has the next beat synthesized while one is heard, also one that arrives late', () => {
        const { player } = createPlayer();
        const { voice, events } = fakeVoice();
        const prepared: string[] = [];
        player.setVoice({ ...voice, prepare: (next) => { prepared.push(next.id); } });
        player.load([beat('a')]);
        events()?.start();
        expect(prepared).toEqual([]);
        player.load([beat('a'), beat('b')]);
        expect(prepared).toEqual(['b']);
        events()?.start();
        expect(prepared).toEqual(['b', 'b']);
    });

    test('goes on silently when the voice fails or never ends', () => {
        for (const breakVoice of ['fail', 'hang'] as const) {
            const { player, run, now } = createPlayer();
            const { voice, spoken, events } = fakeVoice();
            player.setVoice(voice);
            player.load([beat('a'), beat('b')]);
            if (breakVoice === 'fail') events()?.fail();
            run(60_000);
            expect([breakVoice, now(), spoken]).toEqual([breakVoice, 'b', ['a']]);
            expect(player.getSnapshot().playing).toBe(false);
        }
    });

    test('pauses when another reading takes over, and stops her voice on reset', () => {
        const { player, run, now } = createPlayer();
        const { voice, events, stopped } = fakeVoice();
        player.setVoice(voice);
        player.load([beat('a'), beat('b')]);
        events()?.interrupted();
        run(20_000);
        expect(player.getSnapshot().paused).toBe(true);
        expect(now()).toBe('a');
        player.resume();
        const before = stopped();
        player.reset();
        expect(stopped()).toBe(before + 1);
        expect(player.getSnapshot().beats).toEqual([]);
    });
});

test('gives up the audio made ahead once its line will not be said', () => {
    const { player } = createPlayer();
    const retired: string[] = [];
    let events: VoiceEvents | undefined;
    player.setVoice({
        busy: () => false,
        speak: (_beat, handlers) => {
            events = handlers;
            return () => undefined;
        },
        prepare: (next) => () => { retired.push(next.id); },
    });
    player.load([beat('a'), beat('b')]);
    events?.start();
    player.pause();
    expect(retired).toEqual([]);
    player.load([beat('a'), beat('c')]);
    expect(retired).toEqual(['b']);
    player.resume();
    events?.start();
    player.setVoice(null);
    expect(retired).toEqual(['b', 'c']);
});
