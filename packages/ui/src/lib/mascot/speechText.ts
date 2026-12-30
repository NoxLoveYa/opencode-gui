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
