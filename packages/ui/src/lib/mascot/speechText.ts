const BEAT_WORDS = 30;

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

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
    const segments = Array.from(sentenceSegmenter.segment(text), ({ segment }) => segment);
    return segments.flatMap((segment, index) => {
        const value = segment.trim();
        if (!value) return [];
        const complete = textComplete || index < segments.length - 1 || CLOSED_FULL_WIDTH.test(segment);
        return [{ text: value, complete }];
    });
};

export const countWords = (text: string): number => {
    let count = 0;
    for (const piece of wordSegmenter.segment(text)) if (piece.isWordLike) count += 1;
    return count;
};

export const beatChunks = (sentence: string, limit = BEAT_WORDS): string[] => {
    const pieces = Array.from(wordSegmenter.segment(sentence));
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
    for (const piece of wordSegmenter.segment(text)) if (piece.isWordLike) starts.push(piece.index);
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

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
    [/\b(?:https?|wss?|ssh|git|postgres(?:ql)?|mongodb(?:\+srv)?|redis):\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?。！？]/gi, '…'],
    [/(?<![\w.])(?:localhost(?=:\d)|(?:\d{1,3}\.){3}\d{1,3})(?::\d{1,5})?(?![\w.]*\d)/gi, '…'],
    [/\bBearer\s+[\w.~+/=-]{8,}/gi, '…'],
    [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '…'],
    [/\b(?:sk|pk|rk|ghp|gho|ghu|ghs|github_pat|glpat|xox[abprs]|npm|hf)[-_][A-Za-z0-9_*-]{6,}/g, '…'],
    [/\b(?:AKIA|ASIA|AIza)[A-Za-z0-9_-]{8,}/g, '…'],
    [/((?:password|passwd|secret|token|api[_ -]?key)["']?\s*[=:]\s*["']?)[^\s"',;]+/gi, '$1…'],
    [/(?<![\w-])(?=(?:[\w+=-]*\d){4})(?=[\w+=-]*[A-Za-z])[\w+=-]{32,}/g, '…'],
];

export const redactSpoken = (text: string): string => SECRET_PATTERNS
    .reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text)
    .replace(/[^\S\n]{2,}/g, ' ')
    .trim();
