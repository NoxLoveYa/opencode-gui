import { expect, test } from 'bun:test';

import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import type { FormRequest, Part } from '@/lib/opencode/model';

import { createReadingVoice } from './readingVoice';
import type { SceneInput } from './scene';
import { createSceneDirector } from './sceneDirector';
import { createSpeechPlayer } from './speechPlayer';
import type { MascotBeat } from './types';

const lines = {
    error: 'Something went wrong.', retry: 'Trying again.', stopped: 'Stopped.', board: 'On the board.', rest: 'More in the transcript.',
    secret: 'A secret request is waiting for you.',
    permission: { shell: 'Shell?', edit: 'Edit?', read: 'Read?', web: 'Web?', folder: 'Folder?', other: 'Tool?' },
};
const user: LatestReplyRecord = { info: { id: 'msg_user', role: 'user', sessionID: 'ses_1', time: { created: 1 } }, parts: [] };

const reply = (parts: Part[], complete: boolean): LatestReplyRecord => ({
    info: {
        id: 'msg_reply', role: 'assistant', sessionID: 'ses_1', agent: 'build', providerID: 'anthropic', modelID: 'opus',
        time: complete ? { created: 2, completed: 3 } : { created: 2 }, finish: complete ? 'stop' : undefined,
    },
    parts,
});
const text = (value: string): Part => ({ id: 'msg_reply:text:0', sessionID: 'ses_1', messageID: 'msg_reply', type: 'text', text: value });

const input = (extra: Partial<SceneInput>): SceneInput => ({
    records: [user], lines, status: { type: 'idle' }, working: false, permissions: [], forms: [], quiet: false, ...extra,
});

// What she says for a scene: every line as the caption shows it and as it is handed to text to speech.
const heard = (beats: readonly MascotBeat[]) => {
    const captions: string[] = [];
    const spoken: string[] = [];
    const player = createSpeechPlayer({ frames: () => () => undefined, now: () => 0 });
    player.setVoice(createReadingVoice(async (_key, value, options) => {
        if (!options?.prepareOnly) spoken.push(value);
    }, () => undefined));
    player.load(beats);
    for (let at = 0; at < beats.length; at += 1) {
        const { beat, words } = player.getSnapshot();
        captions.push(words.map((word) => beat?.text.slice(word.start, word.end)).join(''));
        player.skip();
    }
    expect(spoken).toEqual(captions);
    return captions;
};

const listening = () => {
    const director = createSceneDirector();
    director(input({}));
    return director;
};

const answer = [
    'The database password is "correct horse. battery! staple" for now.',
    'See https://en.wikipedia.org/wiki/Foo_(bar)?token=abc123#frag for details.',
    'API key: `live key 123` is set.',
].join(' ');

test('no part of a quoted password, a code secret or an address is said, at once or while it streams', () => {
    const said = heard(listening()(input({ records: [user, reply([text(answer)], true)] })).beats);
    expect(said).toEqual(['The database password is "…" for now.', 'See … for details.', 'API key: … is set.']);

    const director = listening();
    const streamed = new Set<string>();
    for (let end = 1; end <= answer.length; end += 1) {
        const scene = director(input({ records: [user, reply([text(answer.slice(0, end))], false)], status: { type: 'busy' }, working: true }));
        for (const beat of scene.beats) streamed.add(beat.text);
    }
    for (const beat of director(input({ records: [user, reply([text(answer)], true)] })).beats) streamed.add(beat.text);
    expect([...streamed]).toEqual(said);
});

test('a diagnostic and a secret request are said with a fixed line, and a question without what it quotes', () => {
    const detail = 'Cannot reach https://api.example.com/v1?key=abc (password "a b")';
    const retry = listening()(input({ status: { type: 'retry', attempt: 1, message: detail, next: 0 }, working: true }));
    expect(heard(retry.beats)).toEqual([lines.retry]);
    expect(retry.board).toMatchObject([{ kind: 'error', markdown: detail }]);

    const failed: LatestReplyRecord = { info: { id: 'msg_idle', role: 'idle', sessionID: 'ses_1', time: { created: 4 }, outcome: 'failed', error: { type: 'unknown', message: detail } }, parts: [] };
    expect(heard(listening()(input({ records: [user, failed] })).beats)).toEqual([lines.error]);

    const call: Part = {
        id: 'call_1', sessionID: 'ses_1', messageID: 'msg_reply', type: 'tool', callID: 'call_1', tool: 'openchamber_secret',
        state: { status: 'running', input: { action: 'secret.request', parameters: { label: 'Key of db.internal', reason: 'password "a b"' } }, time: { start: 1 } },
    };
    const secret = listening()(input({ records: [user, reply([call], false)], working: true, waiting: [{ id: 'call_1' }] }));
    expect(heard(secret.beats)).toEqual([lines.secret]);

    const form: FormRequest = { id: 'frm_1', sessionID: 'ses_1', title: 'Should I keep the password "hunter two. three" in .env?', fields: [{ key: 'keep', type: 'string' }] };
    expect(heard(listening()(input({ forms: [form] })).beats)).toEqual(['Should I keep the password "…" in .env?']);
});
