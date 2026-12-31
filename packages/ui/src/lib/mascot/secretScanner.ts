import { namableValues, pointingOf, type Pointing } from './secretPointers';
import {
    ABOUT_PASSWORD, ABOUT_SECRET, ADVERB, AFTER_PREDICATE, BEFORE_A_VERB, CHANGED_PART, CHANGES, DETERMINER, FILLER, GIVES_IT, HEAD_NOUN, KEY_OWNER, LINKERS,
    ORDINARY_AFTER_NAME, PASSWORD_NAME, PLACE, PLACE_NOUN, PLAIN_ANSWER, POLISH_NAME, PREDICATE, PROBLEM_NOUN, PURPOSE, REFERS_BACK, SECRET_NAMES, SECRET_PART,
    SPANISH_NAME, STAND_IN, TECH_WORD, TURKISH_NAME, TYPING_CUE, USER_NAMED, VALUE_FOLLOWS, VERB_FORM, VERB_PART, WIDE_PREDICATE,
} from './secretWords';

const HIDDEN = '\uE000';
const COVERED = '\u00a4';

export interface ScanState {
    expects: boolean;
    quote: string | null;
    named: boolean;
}

export const CLEAR_SCAN: ScanState = { expects: false, quote: null, named: false };

type Range = [number, number];

interface Sentence {
    start: number;
    end: number;
    quoted: Range[];
    complete: boolean;
}

interface Reading {
    hidden: Range[];
    quoted: Range[];
    expects: boolean;
    named: boolean;
    values: Range[];
    shaped: Range[];
    points: Pointing;
}

export type ScanMemo = Map<string, Reading>;

export const showHidden = (text: string): string => text
    .replace(new RegExp(`${HIDDEN}(?:[\\s]*${HIDDEN})+`, 'g'), HIDDEN)
    .replaceAll(HIDDEN, '\u2026')
    .replace(/[^\S\n]{2,}/g, ' ')
    .trim();

const INVISIBLE = /[\u00ad\u200b\u200e\u200f\u2060-\u2064\ufeff\u202a-\u202e\u2066-\u2069]|(?<=\p{L})[\u200c\u200d](?=\p{L})/gu;
const BLANK_RUN = /\s+/g;

const trimEndOf = (text: string, set: RegExp): string => {
    let end = text.length;
    while (end > 0 && set.test(text[end - 1])) end -= 1;
    return text.slice(0, end);
};
const STOPS = /[.!?\u3002]/;

const CLOSERS = new Map([
    ['"', '"'], ['\uff02', '\uff02'], ['`', '`'], ['\u201c', '\u201d'], ['\u201e', '\u201c\u201d'], ['\u00ab', '\u00bb'], ['\u00bb', '\u00ab'], ['\u2018', '\u2019'], ['\u201a', '\u2018\u2019'], ["'", "'"], ['\u300c', '\u300d'], ['\u300e', '\u300f'], ['\u300a', '\u300b'],
]);
const BEFORE_OPENING = /^$|[\s([{=:\uff1a,\uff0c\-\u2013\u2014/*\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const SPACE = /\s/;
const LETTER = /[\p{L}\p{N}]/u;
const TERMINATOR = /[.!?\u2026]/;
const WIDE_TERMINATOR = /[\u3002\uff01\uff1f\uff61\u061f\u06d4]/;
const CLOSING_AFTER = /[)\]}\uff09\u300d\u300f\u201d\u2019"']/;
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|mr|mrs|ms|dr|no|nr|z\.b|p\.ej|bzw|ca|\p{L})$/iu;

const opens = (mark: string, before: string, after: string): boolean => {
    if (!CLOSERS.has(mark)) return false;
    if (mark === '"' || mark === "'" || mark === '\u00bb') return BEFORE_OPENING.test(before) && after !== '' && !SPACE.test(after);
    return true;
};

const closes = (open: string, mark: string, after: string): boolean =>
    (CLOSERS.get(open)?.includes(mark) ?? false) && !((mark === "'" || mark === '\u2019') && LETTER.test(after));

interface Split {
    sentences: Sentence[];
    open: { mark: string; at: number } | null;
}

const split = (text: string, carried: string | null, apostrophesOpen: boolean): Split => {
    const sentences: Sentence[] = [];
    let open: { mark: string; at: number } | null = carried ? { mark: carried, at: 0 } : null;
    const lastApostrophe = apostrophesOpen ? text.length : text.search(/'(?![\p{L}\p{N}])[^']*$/u);
    let start = 0;
    let end = 0;
    let quoted: Range[] = [];
    const cut = (end: number, complete: boolean) => {
        if (text.slice(start, end).trim()) sentences.push({ start, end, quoted, complete });
        start = end;
        quoted = [];
    };
    const endsSentence = (at: number): boolean => {
        const next = text[at + 1] ?? '';
        return next === '' || SPACE.test(next);
    };
    for (let at = 0; at < text.length; at += 1) {
        const mark = text[at];
        const after = text[at + 1] ?? '';
        if (open) {
            if (!closes(open.mark, mark, after)) continue;
            quoted.push([Math.max(0, open.at - start), at - start]);
            const inner = text[at - 1] ?? '';
            open = null;
            if ((TERMINATOR.test(inner) && endsSentence(at)) || WIDE_TERMINATOR.test(inner)) cut(at + 1, true);
            continue;
        }
        if (opens(mark, text[at - 1] ?? '', after) && !(mark === "'" && at >= lastApostrophe)) {
            open = { mark, at: at + 1 };
            continue;
        }
        const wide = WIDE_TERMINATOR.test(mark);
        if (!wide && !TERMINATOR.test(mark)) continue;
        if (at >= end) {
            end = at + 1;
            while (end < text.length && (TERMINATOR.test(text[end]) || WIDE_TERMINATOR.test(text[end]) || CLOSING_AFTER.test(text[end]))) end += 1;
        }
        const followed = end >= text.length || SPACE.test(text[end]);
        if (!wide && (!followed || (mark === '.' && ABBREVIATION.test(text.slice(Math.max(start, at - 6), at))))) continue;
        cut(end, wide || end < text.length);
        at = end - 1;
    }
    if (open) quoted.push([Math.max(0, open.at - start), text.length - start]);
    cut(text.length, false);
    return { sentences, open };
};

const MARKED: readonly RegExp[] = [
    /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s<>\u3002\uff01\uff1f\uff0c\u3001\uff1b\uff1a\uff08\uff09\u3010\u3011\u300c\u300d\u300e\u300f\u300a\u300b"`]+/gi,
    /(?<![\w.-])www\.[^\s<>\u3002\uff0c\u3001"`]+/gi,
    /(?<![\w.+-])[\w.+-]+:[^\s@/:]+@[\w-]+(?:\.[\w-]+)+[^\s<>]*/g,
    /(?<![\w.])(?:localhost(?=:\d)|(?:\d{1,3}\.){3}\d{1,3})(?::\d{1,5})?(?![\w.]*\d)/gi,
    /(?<![\w-])(?:Bearer|Basic)\s+[\w.~+/=-]{8,}/gi,
    /(?<![\w-])eyJ[\w-]+\.[\w-]+\.[\w-]+/g,
    /(?<![\w-])(?:sk|pk|rk|ghp|gho|ghu|ghs|github_pat|glpat|xox[abprs]|npm|hf)[-_][A-Za-z0-9_*-]{6,}/g,
    /(?<![\w-])(?:AKIA|ASIA|AIza)[A-Za-z0-9_-]{8,}/g,
];
const LONG_RUN = /(?<![\w+=-])[\w+=-]{32,}/g;
const TRAILING = /[.,;:!?\u2026'\u2019\u201d\u00bb>]/;

const trimmedEnd = (found: string): number => {
    let end = found.length;
    let unopened = found.split(')').length - found.split('(').length;
    while (end > 0 && (TRAILING.test(found[end - 1]) || (found[end - 1] === ')' && unopened > 0))) {
        if (found[end - 1] === ')') unopened -= 1;
        end -= 1;
    }
    return end;
};

const marked = (text: string): Range[] => {
    const ranges: Range[] = [];
    for (const pattern of MARKED) {
        for (const match of text.matchAll(pattern)) ranges.push([match.index, match.index + trimmedEnd(match[0])]);
    }
    for (const match of text.matchAll(LONG_RUN)) {
        if (/[A-Za-z]/.test(match[0]) && (match[0].match(/\d/g)?.length ?? 0) >= 4) ranges.push([match.index, match.index + match[0].length]);
    }
    return ranges;
};

interface Name {
    start: number;
    end: number;
    word: string;
}

const NAMES = new RegExp(SECRET_NAMES, 'giu');
const IDENTIFIER = /[A-Za-z][A-Za-z0-9]*(?:[_.-][A-Za-z0-9]+)*/g;
const CAMEL = /[_.-]+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/;

const isSecretIdentifier = (name: string): boolean => {
    const parts = name.split(CAMEL).filter(Boolean).map((part) => part.toLowerCase());
    if (parts.length < 2) return /^[A-Z]{2,}(?:PASSWORD|PASSWD|SECRET|TOKEN)$/.test(name);
    if (VERB_PART.test(parts[0])) return false;
    return parts.some((part, at) => SECRET_PART.test(part) || (part === 'key' && at > 0 && KEY_OWNER.test(parts[at - 1])));
};

const namesIn = (text: string): Name[] => {
    const found: Name[] = Array.from(text.matchAll(NAMES), (match) => ({ start: match.index, end: match.index + match[0].length, word: match[0] }));
    for (const match of text.matchAll(IDENTIFIER)) {
        if (isSecretIdentifier(match[0])) found.push({ start: match.index, end: match.index + match[0].length, word: match[0] });
    }
    return found.sort((left, right) => left.start - right.start);
};

const SIGNS = String.raw`(?<sign>[:\uff1a=\uff1d|\uff5c\u2192\u21d2]|->|=>|(?<=\s)(?:--?|[\u2013\u2014])(?=\s))`;
const SEPARATORS = new RegExp(
    String.raw`${SIGNS}|(?<aside>[(\uff08])|(?<line>\n)|(?<linker>${LINKERS})|(?<set>(?<![\p{L}\p{N}_])(?:to|from|with|by|par|por|zu|as|of|called|named|like|auf|jako|sur|à|su|para|naar|op|na|a)(?![\p{L}\p{N}_])|を|に)`,
    'giu',
);
const WORD = /[\p{L}\p{M}\p{N}_'\u2019.-]+/gu;
const NOTHING_LEFT = /^[\s.!?\u2026\u3002\uff01\uff1f:\uff1a=\-\u2013\u2014"'`\u201c\u201d\u2018\u2019\u00ab\u00bb()\uff08\uff09*,;]*$/u;
const LATIN_VALUE = /^[\s"'`]*[A-Za-z0-9!@#$%^&*]/;
const HAS_LATIN = /[A-Za-z0-9]/;
const AFTER_NAME_LATIN = /^\s*(?=[A-Za-z0-9!@#$%^&*])/;

const wordsOf = (text: string, limit: number): string[] => {
    const found: string[] = [];
    for (const match of text.matchAll(WORD)) {
        found.push(trimEndOf(match[0].replace(/^[.'\u2019-]+/, ''), /[.'\u2019-]/));
        if (found.length >= limit) break;
    }
    return found;
};

const standsForNothing = (value: string): boolean =>
    STAND_IN.test(value) || /^(?:however|though|too|then|instead|therefore|again|indeed|obviously)$/i.test(value) || DETERMINER.test(value) || ABOUT_PASSWORD.test(value) || PREDICATE.test(value) || PLAIN_ANSWER.test(value) || ADVERB.test(value);

const describes = (rest: string, linker: string): boolean => {
    if (WIDE_PREDICATE.test(rest.slice(0, 120))) return true;
    const head = rest.slice(0, 80);
    const words = wordsOf(head, 8);
    let at = 0;
    while (at < words.length - 1 && ADVERB.test(words[at])) at += 1;
    const [word, next] = [words[at], words[at + 1]];
    if (!word) return false;
    if (PLACE.test(word)) {
        if (next === undefined || !DETERMINER.test(next)) return false;
        const noun = words.slice(at + 2).findIndex((item) => PLACE_NOUN.test(item));
        const beyond = noun < 0 ? undefined : words[at + 3 + noun];
        return noun >= 0 && noun < 3 && (beyond === undefined || AFTER_PREDICATE.test(beyond));
    }
    if (DETERMINER.test(word)) return /^(?:contains?|includes?)$/i.test(linker) || (next !== undefined && PROBLEM_NOUN.test(next));
    if (!PREDICATE.test(word)) return false;
    if (!next || AFTER_PREDICATE.test(next)) return true;
    const gap = head.slice(head.indexOf(word) + word.length);
    const named = /^\s*[,;]\s*(?:(?:namely|that is)\s+)?([^\s,;:]+)\s*$/.exec(rest.slice(rest.indexOf(word) + word.length));
    if (named && !standsForNothing(trimEndOf(named[1], STOPS))) return false;
    return /^\s*[^\p{L}\p{N}\s]/u.test(gap);
};

const valueEnd = (text: string): number => {
    let end = text.length;
    while (end > 0 && /[\s.\u3002!\uff01]/.test(text[end - 1])) end -= 1;
    while (end > 0 && /[?\uff1f\u061f\s]/.test(text[end - 1])) end -= 1;
    return end;
};

const onlyFiller = (text: string): boolean => {
    const words = wordsOf(text, 8).filter(Boolean);
    const wide = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
    if (wide > 0) return wide <= 4;
    return words.length <= 6 && words.every((word) => FILLER.test(word) || /^\d+\.?$/.test(word));
};

const NEAR = 80;

const withoutNames = (text: string, names: readonly Name[], from = 0): string => {
    let rest = '';
    let at = from;
    for (const name of names) {
        if (name.start < at || name.start >= from + text.length) continue;
        rest += text.slice(at - from, name.start - from);
        at = name.end;
    }
    return rest + text.slice(at - from);
};

interface Separated {
    hidden: Range[];
    expects: boolean;
}

const afterNames = (text: string, names: readonly Name[], quoted: readonly Range[], end: number): Separated => {
    const hidden: Range[] = [];
    const changes = CHANGES.test(text);
    const polish = names.some((name) => POLISH_NAME.test(name.word));
    const spanish = names.some((name) => SPANISH_NAME.test(name.word));
    const separators = new RegExp(polish ? SEPARATORS.source.replace('(?<linker>', String.raw`(?<linker>(?<![\p{L}])(?:to|jest|brzmi|b\u0119dzie|wynosi)(?![\p{L}])|`) : SEPARATORS.source, 'giu');
    separators.lastIndex = names[0].end;
    let lastName = 0;
    const quotedAt = new Map(quoted.map((range) => [range[0], range]));
    for (let found = separators.exec(text); found; found = separators.exec(text)) {
        while (lastName + 1 < names.length && names[lastName + 1].end <= found.index) lastName += 1;
        const name = names[lastName];
        const sign = found[0];
        const kind = found.groups ?? {};
        const after = found.index + sign.length;
        const rest = text.slice(after);
        if ((sign === ':' || sign === '\uff1a') && /\d/.test(text.charAt(found.index - 1)) && /^\d/.test(rest)) continue;
        if (kind.line !== undefined) {
            const lineStart = text.lastIndexOf('\n', found.index - 1) + 1;
            const announces = name.end <= found.index && name.start >= lineStart && found.index - name.end < NEAR
                && (!LETTER.test(text.slice(name.end, found.index)) || (found.index - lineStart < NEAR
                    && onlyFiller(withoutNames(text.slice(lineStart, found.index), names.slice(Math.max(0, lastName - 3), lastName + 1), lineStart))));
            if (!announces) continue;
        }
        if (kind.set !== undefined) {
            const word = sign.toLowerCase();
            const next = wordsOf(rest.slice(0, 40), 1)[0] ?? '';
            if (word === 'a' && !(spanish && changes)) continue;
            if (/^(?:to|from|with|by|par|por|zu|auf|sur|\u00e0|su|para|naar|op|na|\u306b)$/.test(word)) {
                if (!changes && word !== '\u306b') continue;
                if (word !== '\u306b' && (DETERMINER.test(next) || (word === 'to' && PURPOSE.test(next)))) continue;
                if (word === '\u306b' && !HAS_LATIN.test(text.slice(name.end))) continue;
            } else if (word === '\u3092') {
                if (!HAS_LATIN.test(rest) && !/["'`\u300c]/.test(rest)) continue;
            } else if (DETERMINER.test(next)) continue;
            if (word === 'of' && LETTER.test(text.slice(name.end, found.index))) continue;
        }
        if (kind.aside !== undefined) {
            if (found.index - name.end >= NEAR || LETTER.test(text.slice(name.end, found.index))) continue;
            const close = rest.search(/[)\uff09]/);
            hidden.push([after, close < 0 ? end : after + close]);
            continue;
        }
        const start = after + (rest.length - rest.replace(/^[\s*_]+/, '').length);
        if (NOTHING_LEFT.test(rest)) return { hidden, expects: true };
        if (kind.linker !== undefined && found.index - name.end < NEAR && VERB_FORM.test(rest.slice(0, NEAR))
            && ABOUT_SECRET.test(text.slice(name.end, found.index))) continue;
        if (kind.set !== undefined && CHANGED_PART.test(text.slice(name.end, name.end + NEAR))) continue;
        const value = quotedAt.get(start + 1);
        if (value) {
            hidden.push(value);
            const tail = text.slice(value[1] + 1);
            if (/^\s*(?:or|and|ou|oder|y|\/|\+)(?!\p{L})/iu.test(tail)) return { hidden: [...hidden, [value[1] + 1, end]], expects: false };
            separators.lastIndex = value[1] + 1;
            continue;
        }
        if (kind.linker !== undefined && describes(rest, sign)) continue;
        if (start < end) hidden.push([start, end]);
        return { hidden, expects: false };
    }
    return { hidden, expects: false };
};

const PRECEDING_LINK = /(?<![\p{L}\p{N}])(?:is|as|was|are|est|es|ist|\u00e8|\u00e9)(?![\p{L}\p{N}])|['\u2019]s(?![\p{L}])|\u662f/giu;
const BETWEEN_LINK_AND_NAME = /^\s*(?:(?:the|a|an|your|my|our|their|its|le|la|el|das|der|die|il|o)\s+)?(?:(?:new|old|admin|database|db|root|user|temporary|default|current|correct|main|real|actual|server|api|app)\s+)*$/iu;
const CLAUSE = /[,;:\uff0c\uff1a.!?(]/g;

const beforeName = (text: string, name: Name): Range[] => {
    const from = Math.max(0, name.start - 90);
    const window = text.slice(from, name.start);
    const link = Array.from(window.matchAll(PRECEDING_LINK)).at(-1);
    if (!link || !BETWEEN_LINK_AND_NAME.test(window.slice(link.index + link[0].length))) return [];
    let subject = window.slice(0, link.index);
    const clause = Array.from(subject.matchAll(CLAUSE)).at(-1);
    const clauseAt = clause ? clause.index + 1 : 0;
    subject = subject.slice(clauseAt);
    const found = Array.from(subject.matchAll(/[^\s"'`]+/g));
    let first = found.length;
    while (first > 0 && !STAND_IN.test(found[first - 1][0]) && !DETERMINER.test(found[first - 1][0])
        && !TYPING_CUE.test(`${found[first - 1][0]} `) && !/^(?:keep|set|note|treat|save|store|chose|choose|picked|have)$/i.test(found[first - 1][0])) first -= 1;
    const behind = found[first - 1]?.[0];
    let value = found.slice(first);
    let clauseStart = clauseAt;
    if (value.length === 0 && clause && found.every((word) => STAND_IN.test(word[0]) || DETERMINER.test(word[0]))) {
        const head = window.slice(0, clause.index);
        clauseStart = (Array.from(head.matchAll(CLAUSE)).at(-1)?.index ?? -1) + 1;
        const said = Array.from(head.slice(clauseStart).matchAll(/[^\s"'`]+/g));
        value = said.length <= 2 && !said.some((word) => STAND_IN.test(word[0]) || DETERMINER.test(word[0])) ? said : [];
        first = found.length;
    }
    if (value.length === 0 || value.length > 4 || (first < found.length && behind && DETERMINER.test(behind) && !/^that$/i.test(behind))) return [];
    const offset = from + clauseStart;
    return [[offset + value[0].index, offset + value[value.length - 1].index + value[value.length - 1][0].length]];
};

const besideName = (text: string, name: Name, end: number): Range[] => {
    const rest = text.slice(name.end);
    const next = /^\s+([^\s,;:()"'`]+)/.exec(rest);
    const before = text.slice(Math.max(0, name.start - 40), name.start);
    const value = trimEndOf(next?.[1] ?? '', STOPS);
    const alone = next !== null && /^[.!?\u3002]*\s*$/.test(rest.slice(next[0].length)) && onlyFiller(before);
    if (next && PASSWORD_NAME.test(name.word) && (alone || TYPING_CUE.test(before) || USER_NAMED.test(before))
        && !ABOUT_PASSWORD.test(value) && !PREDICATE.test(value)) {
        const start = name.end + next[0].length - next[1].length;
        return [[start, start + value.length]];
    }
    const otherScript = Array.from(name.word).some((letter) => (letter.codePointAt(0) ?? 0) > 0x24f) || TURKISH_NAME.test(name.word);
    if (otherScript && AFTER_NAME_LATIN.test(rest) && LATIN_VALUE.test(rest)) return [[name.end, end]];
    if (!otherScript) {
        if (!next || !LETTER.test(value) || standsForNothing(value) || ABOUT_PASSWORD.test(value) || ORDINARY_AFTER_NAME.test(value) || HEAD_NOUN.test(value)) return [];
        if (!(CAPITAL.test(value) || alone || TYPING_CUE.test(before) || BEFORE_A_VERB.test(rest))) return [];
        const start = name.end + next[0].length - next[1].length;
        return [[start, start + value.length]];
    }
    const subject = /([A-Za-z0-9!@#$%^&*._-]+)\s*(?:\u304c|\u306f|\u662f)\s*$/.exec(text.slice(Math.max(0, name.start - 80), name.start));
    if (!subject) return [];
    const start = Math.max(0, name.start - 80) + subject.index;
    return [[start, start + subject[1].length]];
};

const POINTED = [
    /(?<!\p{L})(?:use|using|try|enter|type|paste)\s+([^\s,;:()"'`]+)(?=\s*(?:$|[.,;!?)]|\s(?:instead|to|as|for|and|or|when|until|if|now|from)(?!\p{L})))/giu,
    /(?<!\p{L})(?:used?|using|set|chose|choose|picked|entered|typed)\s+([^\s,;:()"'`]+)\s+(?:as|for)(?!\p{L})/giu,
];
const CAPITAL = /^\p{Lu}/u;
const APPOSED = /^\s*,\s*([^\s,;:()"'`.!?]+)\s*(?:,|[.!?]*\s*$)/u;
const ASIDE_WORD = /[(\uff08]\s*([^\s()\uff08\uff09"'`]+)\s*[)\uff09]/gu;
const BEFORE_VERB = /^\s+([^\s,;:()"'`]+)\s+(?:has|is|was|will|should|does|did|expired|expires|still|no longer)(?!\p{L})/iu;

const pointed = (text: string, names: readonly Name[]): Range[] => {
    const found: Array<{ value: string; at: number }> = [];
    for (const pattern of names.length > 0 ? [...POINTED, ASIDE_WORD] : POINTED) {
        for (const match of text.matchAll(pattern)) found.push({ value: match[1], at: match.index + match[0].indexOf(match[1]) });
    }
    for (const name of names) {
        const rest = text.slice(name.end);
        const password = PASSWORD_NAME.test(name.word);
        const match = APPOSED.exec(rest) ?? (password ? BEFORE_VERB.exec(rest) : null);
        // "the token, cache, and logs" is a list: beside other names only a capitalised word is a value.
        if (match && (password || CAPITAL.test(match[1]))) found.push({ value: match[1], at: name.end + match[0].indexOf(match[1]) });
    }
    return found.flatMap(({ value, at }): Range[] => {
        const bare = trimEndOf(value, STOPS);
        return standsForNothing(bare) ? [] : [[at, at + bare.length]];
    });
};

const CHUNK = /[^\s"'`\u201c\u201d\u2018\u00ab\u00bb()[\]{}<>,;\u3000-\u303f\uff00-\uff65\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const SYMBOL_INSIDE = /[\p{L}\p{N}][!@#$%^&*~+=]+[\p{L}\p{N}!@#$%^&*]/u;

const looksGenerated = (text: string): Range[] => Array.from(text.matchAll(CHUNK)).flatMap((match): Range[] => {
    const chunk = trimEndOf(match[0], /[.:!?]/);
    if (chunk.length < 4 || TECH_WORD.test(chunk)) return [];
    const mixed = (/\d/.test(chunk) && /[A-Za-z]/.test(chunk)) || SYMBOL_INSIDE.test(chunk) || /^\d{4,}$/.test(chunk);
    return mixed ? [[match.index, match.index + chunk.length]] : [];
});

const readSentence = (text: string, quoted: readonly Range[], afterNamed: boolean, answers: boolean): Reading => {
    const hidden = marked(text);
    let clean = text;
    for (const [from, to] of hidden) clean = clean.slice(0, from) + COVERED.repeat(to - from) + clean.slice(to);
    const names = namesIn(clean);
    const soft = [...quoted, ...looksGenerated(clean)];
    let expects = false;
    const end = valueEnd(clean);
    const back = afterNamed ? REFERS_BACK.exec(clean) ?? GIVES_IT.exec(clean) : null;
    if (afterNamed && GIVES_IT.test(clean)) {
        hidden.push(...soft);
        const next = /^\s*\p{L}+\s+([^\s,;:()"'`]+)/u.exec(clean);
        const value = trimEndOf(next?.[1] ?? '', STOPS);
        if (next && !ABOUT_PASSWORD.test(value) && !DETERMINER.test(next[1])) {
            const start = next[0].length - next[1].length;
            hidden.push([start, start + value.length]);
        }
    }
    const joined: Name[] = back && !names.some((name) => name.start < back[0].length)
        ? [{ start: 0, end: back[0].length, word: '' }, ...names]
        : names;
    let valued = false;
    if (answers) {
        const first = /^\s*([^\s,;:.!?]+)(?:\s+[^\s,;:.!?]+)?(?=\s*(?:[,;.!?]|$))/u.exec(clean);
        if (first && !standsForNothing(first[1])) hidden.push([0, first[0].length]);
    }
    if (joined.length > 0) {
        const after = afterNames(clean, joined, quoted, end);
        hidden.push(...after.hidden);
        expects = after.expects;
        valued = after.hidden.length > 0;
    }
    for (const name of names) hidden.push(...beforeName(clean, name), ...besideName(clean, name, end));
    if (names.length > 0 || afterNamed) hidden.push(...pointed(clean, names));
    for (const match of clean.matchAll(/(?<![\w-])--?(?:password|passwd|token|secret|api-?key|p(?=\s))[ =]+([^\s"'`]+)/gi)) {
        if (match[0].startsWith('-p') && names.length === 0) continue;
        hidden.push([match.index + match[0].length - match[1].length, match.index + match[0].length]);
    }
    if (names.length > 0 && VALUE_FOLLOWS.test(clean)) expects = true;
    const lone = /^\s*([^\s.!?]+)[.!?]*\s*$/.exec(clean);
    if (lone && !PLAIN_ANSWER.test(lone[1]) && LETTER.test(lone[1]) && !WIDE_TERMINATOR.test(clean)) {
        soft.push([clean.indexOf(lone[1]), clean.indexOf(lone[1]) + lone[1].length]);
    }
    if (names.length > 0 && !expects && !valued && onlyFiller(withoutNames(clean, names))) expects = true;
    const shaped = looksGenerated(clean);
    return { hidden, quoted: soft, expects, named: names.length > 0, values: namableValues(clean, names), shaped, points: pointingOf(clean, names) };
};

const covered = (text: string, ranges: Range[]): string => {
    let out = '';
    let at = 0;
    for (const [from, to] of [...ranges].sort((left, right) => left[0] - right[0] || left[1] - right[1])) {
        if (to <= from || to <= at) continue;
        const start = Math.max(from, at);
        const value = text.slice(start, to);
        const lead = value.length - value.trimStart().length;
        const tail = value.length - value.trimEnd().length;
        out += text.slice(at, start + lead) + (value.trim() ? HIDDEN : '') + text.slice(to - tail, to);
        at = to;
    }
    return out + text.slice(at);
};

const WIDE = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;
const oneLine = (text: string): string => text.split('\n').map((line) => line.trim()).filter(Boolean)
    .reduce((said, line) => (!said ? line : `${said}${WIDE.test(said.at(-1) ?? '') && WIDE.test(line[0]) ? '' : ' '}${line}`), '');

const hasTable = (text: string): boolean => {
    let barred = false;
    for (const line of text.split('\n')) {
        const bar = line.includes('|');
        if (bar && barred) return true;
        barred = bar;
    }
    return false;
};

interface Scan {
    sentences: string[];
    state: ScanState;
    held: boolean;
}

interface ScanOptions {
    sealed: boolean;
    memo?: ScanMemo;
    // What the sentence after this block points at, or null while it is still being written. Asked only when it matters.
    follows?: () => Pointing | null;
}

const normalized = (block: string): string => block.replace(INVISIBLE, '').replace(BLANK_RUN, (run) => (run.includes('\n') ? '\n' : ' '));

const pointingFrom = (sentence: string): Pointing => pointingOf(sentence, namesIn(sentence));

export const openingPointing = (block: string, sealed: boolean): Pointing | null => {
    const text = normalized(block);
    const [first] = split(text, null, !sealed).sentences;
    if (!first || !(sealed || first.complete)) return sealed ? 0 : null;
    return pointingFrom(text.slice(first.start, first.end));
};

// The ranges that no hidden one covers, in one pass over both.
const uncovered = (ranges: readonly Range[], hidden: readonly Range[]): Range[] => {
    const covers = [...hidden].sort((left, right) => left[0] - right[0]);
    let next = 0;
    let reach = 0;
    return [...ranges].sort((left, right) => left[0] - right[0]).filter(([from, to]) => {
        for (; next < covers.length && covers[next][0] <= from; next += 1) reach = Math.max(reach, covers[next][1]);
        return reach < to;
    });
};

export const scanBlock = (state: ScanState, block: string, { sealed, memo, follows }: ScanOptions): Scan => {
    const text = normalized(block);
    const named = namesIn(text).length > 0;
    const { sentences, open } = split(text, state.quote, !sealed || named);
    const table = named && hasTable(text);
    const lone = state.named && /^\s*\S+\s*$/.test(text) && !/[.!?\u3002\uff01\uff1f]\s*$/u.test(text);
    const said: string[] = [];
    let expects = false;
    let afterNamed = state.named;
    let asked = false;
    let held = false;
    for (const [at, sentence] of sentences.entries()) {
        const complete = sealed || sentence.complete;
        if (!sealed && !complete) break;
        const own = text.slice(sentence.start, sentence.end);
        const key: string = `${afterNamed ? 1 : 0}${asked ? 1 : 0}${sentence.quoted.join(';')}|${own}`;
        let reading: Reading | undefined = memo?.get(key);
        if (!reading) {
            reading = readSentence(own, sentence.quoted, afterNamed, asked);
            memo?.set(key, reading);
        }
        const whole = state.expects || expects || table || lone;
        const hidden: Range[] = whole ? [[0, own.length]] : [...reading.hidden, ...(named ? reading.quoted : [])];
        if (at === 0 && state.quote) hidden.push(...sentence.quoted.slice(0, 1));
        if (sealed && open && at === sentences.length - 1) hidden.push([sentence.quoted.at(-1)?.[0] ?? 0, own.length]);
        if (!sealed && !named && !whole && reading.quoted.length > 0) break;
        const atRisk = whole ? [] : uncovered([...reading.values, ...reading.quoted], hidden);
        if (atRisk.length > 0) {
            const next = sentences[at + 1];
            const points = next && (sealed || next.complete) ? pointingFrom(text.slice(next.start, next.end))
                : !sealed ? null : follows ? follows() : 0;
            if (points === null) {
                held = true;
                break;
            }
            if (points === 2) hidden.push(...atRisk);
            else if (points === 1) hidden.push(...reading.shaped);
        }
        const out = oneLine(covered(own, hidden));
        if (LETTER.test(out)) said.push(out);
        expects = reading.expects;
        afterNamed = reading.named;
        asked = reading.named && /[?\uff1f\u061f]\s*$/.test(own);
    }
    return {
        sentences: said,
        state: { expects: sentences.length > 0 ? expects : state.expects, quote: open?.mark ?? null, named },
        held,
    };
};

export const scanWhole = (text: string): string[] => scanBlock(CLEAR_SCAN, text, { sealed: true }).sentences;
