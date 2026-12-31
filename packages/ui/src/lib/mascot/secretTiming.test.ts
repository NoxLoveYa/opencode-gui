import { expect, test } from 'bun:test';

import { pointingOf } from './secretPointers';
import * as lists from './secretWords';

const COUNTS = [100, 10_000];
const BUDGET_MS = 200;

const overBudget = (run: (text: string) => void, lead: string, word: string, tail: string, counts: readonly number[]): string[] => {
    for (const count of counts) {
        for (const gap of [' ', '']) {
            const text = `${lead}${`${word}${gap}`.repeat(count)}${tail}`;
            const started = performance.now();
            run(text);
            const took = performance.now() - started;
            if (took > BUDGET_MS) return [`${JSON.stringify(word + gap)} x${count}: ${Math.round(took)} ms`];
        }
    }
    return [];
};

const slow = (run: (text: string) => void, lead: string, words: readonly string[], tail: string, counts: readonly number[] = COUNTS): string[] => (
    words.flatMap((word) => overBudget(run, lead, word, tail, counts))
);


test('linking words between a pointing word and its noun are read once each', () => {
    expect(slow((text) => pointingOf(text, []), 'this ', ['as', 'is', 'was', 'are', 'your', 'the', 'also', 'para', 'new', 'one', 'il', 'est', 'tu', 'actual', 'es', 'é', 'c', 'das ist'], '0 key.')).toEqual([]);
    // `pointingOf` reads 60 characters before a noun, so the backtracking showed on a short run before each of several.
    const started = performance.now();
    pointingOf(`this ${'as '.repeat(17)}0 key. `.repeat(10), []);
    expect(performance.now() - started).toBeLessThan(BUDGET_MS);
}, 60_000);

test('Japanese, Korean and Chinese pointing particles are read once each', () => {
    expect(slow((text) => pointingOf(text, []), 'これ', ['就是', '便是', 'です', 'こそ', '新しい'], 'x 키', [27, ...COUNTS])).toEqual([]);
}, 60_000);

test('a run of Japanese or Korean predicate words is read once', () => {
    expect(slow((text) => lists.WIDE_PREDICATE.test(text), '', ['まだ', 'すでに', '필요', '설정', '正し'], 'x')).toEqual([]);
}, 60_000);

test('words between a typing cue and its value are read once each', () => {
    expect(slow((text) => lists.TYPING_CUE.test(text), 'use ', ['the new', 'the', 'new', 'a', 'das'], 'x y')).toEqual([]);
}, 60_000);

const wordsOfPattern = (pattern: RegExp): string[] => [...new Set(pattern.source.replace(/\\[pP]\{[^}]*\}|\\[a-zA-Z]/g, ' ').match(/\p{L}+/gu))];

test('no list of secret words takes long over its own words repeated', () => {
    const patterns = Object.entries({ ...lists, SECRET_NAMES: new RegExp(lists.SECRET_NAMES, 'iu') })
        .flatMap(([name, value]) => (value instanceof RegExp ? [{ name, pattern: value }] : []));
    const found = patterns.flatMap(({ name, pattern }) => {
        const unsticky = new RegExp(pattern.source, pattern.flags.replace('g', ''));
        return slow((text) => unsticky.test(text), '', wordsOfPattern(pattern), ' 0').map((line) => `${name} ${line}`);
    });
    expect(found).toEqual([]);
}, 240_000);
