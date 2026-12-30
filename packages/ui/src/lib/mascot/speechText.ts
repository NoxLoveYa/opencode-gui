const BEAT_WORDS = 30;

type Granularity = 'sentence' | 'word';

interface Segment {
    segment: string;
    index: number;
    isWordLike?: boolean;
}

const segmenters = new Map<Granularity, Intl.Segmenter>();

const WIDE_LETTER = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]`;
const SPACED_LETTERS = String.raw`(?:(?!${WIDE_LETTER})[\p{L}\p{M}\p{N}_])+`;
const FALLBACK = {
    sentence: /.*?(?:[.!?\u2026]+["'\u201d\u2019\u00bb)\]]*(?=\s|$)|[\u3002\uff01\uff1f\uff61]+["'\u201d\u2019\u300d\u300f\uff09)\]]*|\n|$)\s*/gsu,
    word: new RegExp(String.raw`${SPACED_LETTERS}(?:['\u2019.](?=[\p{L}\p{N}])${SPACED_LETTERS})*|${WIDE_LETTER}|\s+|[^]`, 'gu'),
} satisfies Record<Granularity, RegExp>;
const WORD_LIKE = /^[\p{L}\p{N}]/u;

const segmentsOf = (text: string, granularity: Granularity): Segment[] => {
    if (!Intl.Segmenter) {
        return Array.from(text.matchAll(FALLBACK[granularity]), (match) => ({
            segment: match[0], index: match.index, isWordLike: WORD_LIKE.test(match[0]),
        })).filter((piece) => piece.segment !== '');
    }
    let segmenter = segmenters.get(granularity);
    if (!segmenter) {
        segmenter = new Intl.Segmenter(undefined, { granularity });
        segmenters.set(granularity, segmenter);
    }
    return Array.from(segmenter.segment(text));
};

const CLOSED_FULL_WIDTH = /[。！？｡][」』）】"'”’]*\s*$/u;
const CLAUSE_END = /[,;:、，；：،؛—]\s*$/u;
const STOP_END = /[.?!:。！？｡؟۔…]["'”’)\]」』）】]*\s*$/u;
const PAUSE_END = /[,;、，；،؛]\s*$/u;
const WIDE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

interface SentencePiece {
    text: string;
    complete: boolean;
}

export const splitSentences = (text: string, textComplete: boolean): SentencePiece[] => {
    const segments = segmentsOf(text, 'sentence').map(({ segment }) => segment);
    return segments.flatMap((segment, index) => {
        const value = segment.trim();
        if (!value) return [];
        const complete = textComplete || index < segments.length - 1 || CLOSED_FULL_WIDTH.test(segment);
        return [{ text: value, complete }];
    });
};

export const countWords = (text: string): number => {
    let count = 0;
    for (const piece of segmentsOf(text, 'word')) if (piece.isWordLike) count += 1;
    return count;
};

export const beatChunks = (sentence: string, limit = BEAT_WORDS): string[] => {
    const pieces = segmentsOf(sentence, 'word');
    const chunks: string[] = [];
    let start = 0;
    let words = 0;
    let clause: { end: number; words: number } | null = null;
    for (const piece of pieces) {
        if (piece.isWordLike && words >= limit) {
            const end = clause && clause.words * 3 >= limit ? clause.end : piece.index;
            chunks.push(sentence.slice(start, end));
            words -= clause && end === clause.end ? clause.words : words;
            start = end;
            clause = null;
        }
        if (piece.isWordLike) words += 1;
        else if (CLAUSE_END.test(piece.segment)) clause = { end: piece.index + piece.segment.length, words };
    }
    chunks.push(sentence.slice(start));
    return chunks.map((chunk) => chunk.trim()).filter(Boolean);
};

export interface CaptionWord {
    start: number;
    end: number;
    ms: number;
    pause: number;
}

const PER_WORD_MS = 95;
const PER_LETTER_MS = 47;
const PER_WIDE_LETTER_MS = 130;
const COMMA_MS = 170;
const STOP_MS = 330;

export const captionWords = (text: string): CaptionWord[] => {
    const starts: number[] = [];
    for (const piece of segmentsOf(text, 'word')) if (piece.isWordLike) starts.push(piece.index);
    if (starts.length === 0) starts.push(0);
    starts[0] = 0;
    return starts.map((start, index) => {
        const end = starts[index + 1] ?? text.length;
        const word = text.slice(start, end);
        const letters = [...word.replace(/[^\p{L}\p{N}]/gu, '')];
        const perLetter = WIDE_SCRIPT.test(word) ? PER_WIDE_LETTER_MS : PER_LETTER_MS;
        return {
            start,
            end,
            ms: PER_WORD_MS + letters.length * perLetter,
            pause: STOP_END.test(word) ? STOP_MS : PAUSE_END.test(word) ? COMMA_MS : 0,
        };
    });
};

const HIDDEN = '\uE000';

const OPENERS = new Map([[')', '('], [']', '['], ['}', '{']]);
const TRAILING = /[.,;:!?\u2026'"`\u2019\u201d\u00bb>]/u;

const occurrences = (text: string, character: string): number => text.split(character).length - 1;

const hide = (span: string): string => {
    let end = span.length;
    while (end > 0) {
        const last = span[end - 1];
        const opener = OPENERS.get(last);
        const part = span.slice(0, end);
        const around = opener ? occurrences(part, last) > occurrences(part, opener) : TRAILING.test(last);
        if (!around) break;
        end -= 1;
    }
    return end === 0 ? span : `${HIDDEN}${span.slice(end)}`;
};

const SECRET_NAME = String.raw`(?:(?:pass(?:word|wd|phrase|code)|pwd|secret|token(?!s\b)|credential|api[_ -]?key|access[_ -]?key|private[_ -]?key)s?(?:[_-]?(?:key|id|value))?`
    + String.raw`|contrase\u00f1a|mot de passe|passwort|kennwort|wachtwoord|senha|has\u0142o|\u043f\u0430\u0440\u043e\u043b\u044c|\u5bc6\u7801|\u5bc6\u78bc|\u30d1\u30b9\u30ef\u30fc\u30c9|\ube44\ubc00\ubc88\ud638)`;
const QUOTED = [
    String.raw`"(?:\\.|[^"\\\n])*"?`, String.raw`'(?:\\.|[^'\\\n])*'?`, '`[^`\\n]*`?',
    '\u201c[^\u201d\\n]*\u201d?', '\u2018[^\u2019\\n]*\u2019?', '\u00ab[^\u00bb\\n]*\u00bb?', '\u201e[^\u201c\u201d\\n]*[\u201c\u201d]?',
    '\u300c[^\u300d\\n]*\u300d?', '\u300e[^\u300f\\n]*\u300f?',
].join('|');
const OPENING_QUOTE = '["\'`\u201c\u2018\u00ab\u201e\u300c\u300e]';
const BEFORE_QUOTE = String.raw`(?:[^\n"'\x60\u201c\u2018\u00ab\u201e\u300c\u300e.!?\u3002\uff01\uff1f]|[.!?](?!\s)|["'\x60](?=\s*[=:\uff1a])){0,60}?`;
const QUOTE_FOLLOWS = String.raw`(?<=[\s=:\uff1a(\[{,\p{Script=Han}\p{Script=Hiragana}\p{Script=Hangul}])`;

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, (match: string, ...groups: string[]) => string]> = [
    [/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>\u3002\uff01\uff1f\uff0c\u3001\uff1b\uff1a\uff08\uff09\u3010\u3011\u300c\u300d\u300e\u300f\u300a\u300b]+/gi, hide],
    [/\bwww\.[^\s<>\u3002\uff0c\u3001]+/gi, hide],
    [/(?<![\w.+-])[\w.+-]+:[^\s@/:]+@[\w-]+(?:\.[\w-]+)+[^\s<>]*/g, hide],
    [/(?<![\w.])(?:localhost(?=:\d)|(?:\d{1,3}\.){3}\d{1,3})(?::\d{1,5})?(?![\w.]*\d)/gi, () => HIDDEN],
    [/\b(?:Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, hide],
    [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, () => HIDDEN],
    [/\b(?:sk|pk|rk|ghp|gho|ghu|ghs|github_pat|glpat|xox[abprs]|npm|hf)[-_][A-Za-z0-9_*-]{6,}/g, () => HIDDEN],
    [/\b(?:AKIA|ASIA|AIza)[A-Za-z0-9_-]{8,}/g, () => HIDDEN],
    [new RegExp(String.raw`(${SECRET_NAME}${BEFORE_QUOTE})${QUOTE_FOLLOWS}(${QUOTED})`, 'giu'),
        (_match, before, quoted) => `${before}${quoted[0]}${HIDDEN}${quoted.length > 1 && /["'`\u201d\u2019\u00bb\u201c\u300d\u300f]$/u.test(quoted) ? quoted.at(-1) : ''}`],
    [new RegExp(String.raw`(${SECRET_NAME}["'\x60]?\s*[=:\uff1a]\s*|--?(?:password|passwd|token|secret|api-?key)[ =]+)(?!${OPENING_QUOTE})([^\s\ue000]+)`, 'giu'),
        (_match, before, value) => `${before}${hide(value)}`],
    [new RegExp(String.raw`(${SECRET_NAME}\s+(?:is|was|are)\s+)(?!${OPENING_QUOTE})((?=\S*[\d!@#$%^&*=+~])[^\s\ue000]+)`, 'giu'),
        (_match, before, value) => `${before}${hide(value)}`],
    [/(?<![\w-])(?=(?:[\w+=-]*\d){4})(?=[\w+=-]*[A-Za-z])[\w+=-]{32,}/g, () => HIDDEN],
];

export const hideSecrets = (text: string): string => SECRET_PATTERNS
    .reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);

export const showHidden = (text: string): string => text
    .replaceAll(HIDDEN, '\u2026')
    .replace(/[^\S\n]{2,}/g, ' ')
    .trim();

export const redactSpoken = (text: string): string => showHidden(hideSecrets(text));
