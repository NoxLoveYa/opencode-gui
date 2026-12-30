import { afterAll, expect, test } from 'bun:test';

// The web build still serves browsers without Intl.Segmenter, where loading this module must not throw.
const segmenter = Object.getOwnPropertyDescriptor(Intl, 'Segmenter');
Reflect.deleteProperty(Intl, 'Segmenter');
const { beatChunks, captionWords, countWords, splitSentences } = await import('./speechText');

afterAll(() => {
    if (segmenter) Object.defineProperty(Intl, 'Segmenter', segmenter);
});

test('cuts sentences, words and lines without Intl.Segmenter', () => {
    expect(splitSentences('It works. Does version 2.5 too? Not ye', false)).toEqual([
        { text: 'It works.', complete: true },
        { text: 'Does version 2.5 too?', complete: true },
        { text: 'Not ye', complete: false },
    ]);
    expect(splitSentences('修正しました。テストも通ります。', true).map((piece) => piece.text)).toEqual(['修正しました。', 'テストも通ります。']);
    expect(countWords("It doesn't break.")).toBe(3);
    expect(beatChunks('one two, three four five', 3)).toEqual(['one two,', 'three four five']);
    const line = 'Done, all of it.';
    const words = captionWords(line);
    expect(words.map((word) => line.slice(word.start, word.end))).toEqual(['Done, ', 'all ', 'of ', 'it.']);
});
