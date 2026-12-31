import { describe, expect, test } from 'bun:test';

import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import type { Part } from '@/lib/opencode/model';

import type { SceneInput } from './scene';
import { createSceneDirector } from './sceneDirector';
import type { MascotScene } from './types';

const lines = {
    error: 'Something went wrong.',
    retry: 'Trying again.',
    stopped: 'Stopped.',
    board: 'It is on the board.', rest: 'The rest is in the transcript.', secret: 'A secret is asked for.',
    permission: { shell: 'Run a command?', edit: 'Change a file?', read: 'Read?', web: 'Go online?', folder: 'Folder?', other: 'Use a tool?' },
};

const user: LatestReplyRecord = { info: { id: 'msg_user', role: 'user', sessionID: 'ses_1', time: { created: 1 } }, parts: [] };

const text = (value: string, ordinal = 0): Part => ({
    id: `msg_reply:text:${ordinal}`, sessionID: 'ses_1', messageID: 'msg_reply', type: 'text', text: value,
});

const tool: Part = {
    id: 'call_1', sessionID: 'ses_1', messageID: 'msg_reply', type: 'tool', callID: 'call_1', tool: 'bash',
    state: { status: 'running', input: {}, time: { start: 1 } },
};

const reply = (parts: Part[], complete: boolean): LatestReplyRecord => ({
    info: {
        id: 'msg_reply', role: 'assistant', sessionID: 'ses_1', agent: 'build', providerID: 'anthropic', modelID: 'opus',
        time: complete ? { created: 2, completed: 3 } : { created: 2 },
        finish: complete ? 'stop' : undefined,
    },
    parts,
});

const input = (records: LatestReplyRecord[], extra: Partial<SceneInput> = {}): SceneInput => ({
    records, lines, status: { type: 'idle' }, working: false, permissions: [], forms: [], quiet: false, ...extra,
});

const busy = (markdown: string) => input([user, reply([text(markdown)], false)], { status: { type: 'busy' }, working: true });
const done = (markdown: string) => input([user, reply([text(markdown)], true)]);
const said = (scene: MascotScene) => scene.beats.map((beat) => beat.text);

const listening = () => {
    const director = createSceneDirector();
    director(input([user]));
    return director;
};

describe('what she says about a session', () => {
    test('speaks a streaming reply sentence by sentence without rewriting what was said', () => {
        const director = listening();
        expect(said(director(busy('The build is fix')))).toEqual([]);
        const first = director(busy('The build is fixed now. The tests are sti'));
        expect(said(first)).toEqual(['The build is fixed now.']);
        const whole = director(done('The build is fixed now. The tests are still running.'));
        expect(whole.beats[0]).toMatchObject({ id: first.beats[0].id, text: first.beats[0].text });
        expect(said(whole)).toEqual(['The build is fixed now.', 'The tests are still running.']);
        expect(whole.mood).toBe('done');
    });

    test('splits languages written without spaces', () => {
        const director = listening();
        expect(said(director(busy('直しました。テストは実行')))).toEqual(['直しました。']);
    });

    test('puts code, tables and long lists on the board and points at the rest of a long reply', () => {
        const scene = listening()(done([
            'Here is the fix.', '```ts', 'const answer = 42;', '```', '## Results', '| name | ms |', '| --- | --- |', '| a | 1 |',
            'One. Two. Three. Four. Five. Six. Seven.', '- a\n- b\n- c\n- d',
        ].join('\n\n').replace('| name | ms |\n\n| --- | --- |\n\n| a | 1 |', '| name | ms |\n| --- | --- |\n| a | 1 |')));
        expect(scene.board.map((item) => item.kind)).toEqual(['code', 'table', 'list']);
        expect(scene.beats[0]).toMatchObject({ text: 'Here is the fix.', boardId: scene.board[0].id, act: 'present' });
        expect(said(scene).some((line) => line.includes('answer') || line.includes('|'))).toBe(false);
        expect(scene.beats).toHaveLength(7);
        expect(scene.beats.at(-1)?.text).toBe(lines.rest);
    });

    test('keeps the words, code and diagrams around a question block, and waits for the whole block', () => {
        const question = '```openui-lang\nroot = Stack([card])\ncard = Card("Which one?", [Button("A")])\n```';
        const blocks = { cards: () => question, questions: () => ['Which one?'] };
        const director = listening();
        const early = director({ ...busy(`Here is the plan.\n\n${question.slice(0, 50)}`), blocks });
        expect(early).toMatchObject({ beats: [{ text: 'Here is the plan.' }], board: [] });
        const scene = director({ ...done(`Here is the plan.\n\n${question}\n\n\`\`\`mermaid\nflowchart LR\n\`\`\``), blocks });
        expect(said(scene)).toEqual(['Here is the plan.', 'Which one?']);
        expect(scene.board.map((item) => item.kind)).toEqual(['questions', 'diagram']);
    });

    test('does not read a half-written table as prose', () => {
        const director = listening();
        expect(said(director(busy('Timings follow.\n\n| name | ms |')))).toEqual(['Timings follow.']);
    });

    test('says a held sentence as soon as a tool call follows it', () => {
        const director = listening();
        const words = 'Opening the Zyxomma panel.';
        expect(said(director(busy(words)))).toEqual([]);
        const scene = director(input([user, reply([text(words), tool], false)], { status: { type: 'busy' }, working: true }));
        expect(said(scene)).toEqual([words]);
    });

    test('keeps only the latest words between tool calls', () => {
        const director = listening();
        const scene = director(input([user, reply([text('Reading the config. Then the tests. Then more.'), tool], false)],
            { status: { type: 'busy' }, working: true }));
        expect(said(scene)).toEqual(['Reading the config.', 'Then the tests.']);
        expect(scene.mood).toBe('working');
    });

    test('never says tokens or addresses', () => {
        const scene = listening()(done('I set API_KEY=sk-live-abcdef123456 and opened https://user:pw@example.com/x today.'));
        expect(/abcdef|example\.com|pw@/.test(said(scene).join(' '))).toBe(false);
    });

    test('counts what was there when the session was opened as already said', () => {
        const director = createSceneDirector();
        const opened = director(done('Old answer.'));
        expect(opened.beats).toMatchObject([{ text: 'Old answer.', recalled: true }]);
    });

    test('does not read an earlier reply again after an undo', () => {
        const director = createSceneDirector();
        const later: LatestReplyRecord = { info: { id: 'msg_later', role: 'user', sessionID: 'ses_1', time: { created: 10 } }, parts: [] };
        director(input([user, reply([text('Earlier answer.')], true), later]));
        const reverted = director(done('Earlier answer.'));
        expect(reverted.beats).toMatchObject([{ text: 'Earlier answer.', recalled: true }]);
    });

    test('says a pending permission by its kind only, and a question as asked', () => {
        const director = createSceneDirector();
        const scene = director(input([user], {
            status: { type: 'busy' }, working: true,
            permissions: [{ id: 'per_1', sessionID: 'ses_1', action: 'shell', resources: ['rm -rf /tmp/secret'] }],
            forms: [{
                id: 'frm_1', sessionID: 'ses_1', title: 'Questions', metadata: { kind: 'question' },
                fields: [{ key: 'db', type: 'string', description: 'Which database should I use?' }],
            }],
        }));
        expect(said(scene)).toEqual(['Which database should I use?', 'Run a command?']);
        expect(scene.beats.every((beat) => !beat.recalled)).toBe(true);
        expect(scene.mood).toBe('permission');
    });

    test('says one short line when stopped or failed, and puts the diagnostic on the board', () => {
        const idle = (outcome: 'interrupted' | 'failed'): LatestReplyRecord => ({
            info: {
                id: 'msg_idle', role: 'idle', sessionID: 'ses_1', time: { created: 4 }, outcome,
                error: outcome === 'failed' ? { type: 'provider', message: 'The key was refused. Check it.' } : undefined,
            },
            parts: [],
        });
        const stopped = listening()(input([user, reply([text('Half a sent')], false), idle('interrupted')]));
        expect(said(stopped)).toEqual(['Stopped.']);
        const failed = listening()(input([user, idle('failed')]));
        expect(said(failed)).toEqual(['Something went wrong.']);
        expect(failed.mood).toBe('error');
        expect(failed.board).toMatchObject([{ kind: 'error', markdown: 'The key was refused. Check it.' }]);
    });

    test('keeps a card of an earlier turn on the board while it still waits', () => {
        const next: LatestReplyRecord = { info: { id: 'msg_next', role: 'user', sessionID: 'ses_1', time: { created: 4 } }, parts: [] };
        const asked: Part = {
            id: 'call_key', sessionID: 'ses_1', messageID: 'msg_reply', type: 'tool', callID: 'call_key', tool: 'openchamber_secret',
            state: { status: 'running', input: { action: 'secret.request', parameters: { label: 'Key', reason: 'To deploy' } }, time: { start: 2 } },
        };
        const board = (waiting: { id: string }[]) => createSceneDirector()(input([user, reply([asked], false), next], { waiting })).board;
        expect(board([{ id: 'call_key' }]).map((item) => [item.id, item.waits])).toEqual([['page:call_key', true]]);
        expect(board([])).toEqual([]);
    });
    test('stays silent for a subagent session', () => {
        expect(listening()({ ...done('Result.'), quiet: true }).beats).toEqual([]);
    });
});
