// What a later sentence can turn into a secret: "Use Zyxomma to sign in. This is your password."
import {
    BARE_NOUN, CJK_POINTING, DETERMINER, FILLER, HEAD_NOUN, OWNED, POINTING, POINTING_AFTER, POINTING_BEFORE_COPULA,
    PREDICATE, STAND_IN, STARTER, VALUE_CUE, VALUE_CUE_AFTER,
} from './secretWords';

export type Range = [number, number];

// 0 points at nothing, 1 only at what is shaped like a value ("that is the code"), 2 at every possible value.
export type Pointing = 0 | 1 | 2;

interface Named {
    start: number;
    end: number;
}

const BEFORE = 60;
const BARE = new RegExp(BARE_NOUN, 'giu');

const pointsAt = (text: string, noun: Named): boolean => {
    const before = text.slice(Math.max(0, noun.start - BEFORE), noun.start);
    if (HEAD_NOUN.test(text.slice(noun.end, noun.end + 24))) return false;
    return POINTING.test(before) || POINTING_BEFORE_COPULA.test(before) || CJK_POINTING.test(before)
        || POINTING_AFTER.test(text.slice(noun.end, noun.end + 40));
};

export const pointingOf = (text: string, names: readonly Named[]): Pointing => {
    if (names.some((name) => pointsAt(text, name))) return 2;
    let found: Pointing = 0;
    for (const match of text.matchAll(BARE)) {
        const noun = { start: match.index, end: match.index + match[0].length };
        if (!pointsAt(text, noun)) continue;
        if (OWNED.test(text.slice(Math.max(0, noun.start - BEFORE), noun.end + 8))) return 2;
        found = 1;
    }
    return found;
};

const TOKEN = /(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{M}\p{N}_]|(?<=[\p{L}\p{N}])[-.'\u2019!@#$%^&*+=~](?=[\p{L}\p{N}]))+/gu;
const OTHER_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Cyrillic}]/u;
const LATIN = /^[A-Za-z0-9]/;
const CAPITAL = /^\p{Lu}/u;

const isWordOfTalk = (word: string): boolean =>
    STAND_IN.test(word) || DETERMINER.test(word) || FILLER.test(word) || PREDICATE.test(word) || STARTER.test(word) || HEAD_NOUN.test(word);

export const namableValues = (text: string, names: readonly Named[]): Range[] => {
    const tokens = Array.from(text.matchAll(TOKEN), (match) => ({ word: match[0], start: match.index, end: match.index + match[0].length }));
    const foreign = OTHER_SCRIPT.test(text);
    const found: Range[] = [];
    let cued = false;
    let name = 0;
    for (const [at, token] of tokens.entries()) {
        const { word, start, end } = token;
        while (name < names.length && names[name].end <= start) name += 1;
        const named = name < names.length && names[name].start < end;
        const next = tokens[at + 1]?.word ?? '';
        const value = !named && !isWordOfTalk(word) && (
            cued
            || (foreign && LATIN.test(word))
            || (CAPITAL.test(word) && (at > 0 || !(DETERMINER.test(next) || STAND_IN.test(next))))
            || VALUE_CUE_AFTER.test(next)
        );
        if (value) found.push([start, end]);
        cued = VALUE_CUE.test(word) || (cued && (DETERMINER.test(word) || FILLER.test(word)));
    }
    return found;
};
