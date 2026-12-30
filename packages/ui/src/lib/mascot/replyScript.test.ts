import { expect, test } from 'bun:test';

import { createReplyReader } from './replyScript';

const reply = [
    'Two things changed. The first is small.', '## Results', '| name | ms |\n| --- | --- |\n| a | 1 |', 'Setext title\n---',
    '- one\n- two\n\n  still two\n- three\n- four', '```ts\nconst a = 1;\n\nconst b = 2;\n```', '> Quoted. Twice.', '1. First.\n2. Second.',
    'One. Two. Three. Four. Five. Six. Seven.', '![shot](shot.png)',
].join('\n\n');

test('a reply read while it grows gives the same script as one read at once', () => {
    const growing = createReplyReader();
    for (let end = 1; end <= reply.length; end += 1) {
        const text = reply.slice(0, end);
        expect(growing(text, { complete: false })).toEqual(createReplyReader()(text, { complete: false }));
    }
    expect(growing(reply, { complete: true })).toEqual(createReplyReader()(reply, { complete: true }));
    expect(growing('Another reply.', { complete: true }).lines).toEqual([{ text: 'Another reply.', board: undefined }]);
});
