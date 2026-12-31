import type { Code, List, Paragraph, PhrasingContent, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';

import type { Pointing } from './secretPointers';
import { CLEAR_SCAN, openingPointing, scanBlock, scanWhole, showHidden, type ScanMemo, type ScanState } from './secretScanner';
import { beatChunks, countWords } from './speechText';
import type { MascotBoardItem } from './types';

const SPOKEN_LINES = 6;
const SHORT_LIST_ITEMS = 3;
const SHORT_LIST_WORDS = 30;

const DIAGRAM_LANGUAGES = new Set(['mermaid', 'dot', 'graphviz', 'plantuml', 'd2']);
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const ENDS_A_PHRASE = /[.?!:。！？：؟۔…]$/u;

export type BoardDraft = Pick<MascotBoardItem, 'kind' | 'title' | 'markdown' | 'asks'>;

export interface ReplyLine {
    text: string;
    board?: number;
}

export interface ReplyScript {
    lines: ReplyLine[];
    board: BoardDraft[];
    questions: string[];
    more: boolean;
}

interface ReplyScriptOptions {
    complete: boolean;
    programQuestions?: (code: string, meta: string | null | undefined) => string[];
}

interface ReadOptions extends ReplyScriptOptions {
    memo: ScanMemo;
}

const phraseText = (nodes: PhrasingContent[]): string => nodes.map((node) => {
    if (node.type === 'text') return node.value.replace(/\*\*|~~/g, '');
    if (node.type === 'inlineCode') return `\`${node.value.replaceAll('`', '')}\``;
    if (node.type === 'break') return '\n';
    if (node.type === 'html') return /^<\/?(?:code|kbd|tt)[\s>]/i.test(node.value) ? '`' : '';
    return 'children' in node ? phraseText(node.children) : '';
}).join('');

const plainText = (nodes: PhrasingContent[]): string => phraseText(nodes)
    .replace(/^\[[ xX]\]\s*/, '')
    .trim();

const blockText = (node: RootContent): string => {
    if (node.type === 'paragraph' || node.type === 'heading') return plainText(node.children);
    return 'children' in node ? node.children.map(blockText).filter(Boolean).join(' ') : '';
};

const sourceOf = (markdown: string, node: { position?: RootContent['position'] }) =>
    markdown.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);

const imagesOf = (nodes: PhrasingContent[]): Array<Extract<PhrasingContent, { type: 'image' }>> => nodes.flatMap((node) => {
    if (node.type === 'image') return [node];
    return 'children' in node ? imagesOf(node.children) : [];
});

const findTable = (source: string) => {
    const lines = source.split('\n');
    const delimiter = lines.findIndex((line, index) => index > 0 && line.includes('|') && line.includes('-')
        && TABLE_DELIMITER.test(line) && lines[index - 1].includes('|'));
    if (delimiter < 0) return null;
    return {
        prose: lines.slice(0, delimiter - 1).join('\n'),
        markdown: lines.slice(delimiter - 1).join('\n'),
        header: lines[delimiter - 1].split('|').map((cell) => cell.trim()).filter(Boolean).join(', '),
    };
};

interface Reading extends ReplyScript {
    unplaced: number[];
    heading: string;
    section: string;
    scan: ScanState;
    // The first block whose last sentence waits for the one after it. Nothing is said past it.
    heldAt?: number;
}

type Follows = () => Pointing | null;

const openingOf = (node: RootContent): string | undefined => {
    if (node.type === 'paragraph' || node.type === 'heading') return plainText(node.children);
    if (node.type === 'list' || node.type === 'listItem' || node.type === 'blockquote') {
        return node.children[0] ? openingOf(node.children[0]) : undefined;
    }
    return undefined;
};

// What the first sentence of a block points at. A block without words yet ("-", ">") may still get some, unless it is final.
const pointingOfBlock = (node: RootContent, sealed: boolean, final: boolean): Pointing | null => {
    if (node.type === 'code') return 0;
    const opening = openingOf(node);
    // A table is shown, not said, from its first bar on.
    if (opening?.startsWith('|')) return 0;
    if (opening === undefined) return final ? 0 : null;
    return openingPointing(opening, sealed);
};

const leafOf = (node: RootContent): RootContent => (
    (node.type === 'list' || node.type === 'listItem' || node.type === 'blockquote') && node.children[0] ? leafOf(node.children[0]) : node
);

// A line after a block's opening, blank or with something new on it: the opening will not grow, though the block may.
const OPENING_ENDED = /\n[ \t>]*[\n\S]/;

const readBlocks = (
    before: Reading, markdown: string, children: readonly RootContent[], [from, to]: [number, number], { complete, programQuestions, memo }: ReadOptions,
): Reading => {
    const script: ReplyScript = {
        lines: before.lines.map((line) => ({ ...line })), board: [...before.board], questions: [...before.questions], more: before.more,
    };
    const unplaced = [...before.unplaced];
    let { heading, section, scan, heldAt } = before;
    let block = from;

    const say = (sentence: string) => {
        for (const chunk of beatChunks(sentence)) {
            const spoken = showHidden(chunk.replaceAll('`', ''));
            if (!spoken) continue;
            if (script.lines.length >= SPOKEN_LINES) {
                script.more = true;
                return;
            }
            const prefix = heading ? `${heading}${ENDS_A_PHRASE.test(heading) ? '' : ':'} ` : '';
            heading = '';
            script.lines.push({ text: `${prefix}${spoken}`, board: unplaced.shift() });
        }
    };

    const show = (item: BoardDraft) => {
        const index = script.board.push(item) - 1;
        const last = script.lines.at(-1);
        if (last && last.board === undefined && unplaced.length === 0) last.board = index;
        else unplaced.push(index);
    };

    const readProse = (text: string, sealed: boolean, follows: Follows): string[] => {
        const read = scanBlock(scan, text, { sealed, memo, follows });
        scan = read.state;
        // An unsealed block ends the reply: nothing comes after it to say too early.
        if (read.held && sealed) heldAt ??= block;
        return read.sentences;
    };

    const sayProse = (text: string, sealed: boolean, follows: Follows) => {
        if (!script.more && heldAt === undefined) readProse(text, sealed, follows).forEach(say);
    };

    // What the first sentence after block `at` points at.
    const followsBlock = (at: number): Follows => () => {
        for (let next = at + 1; next < children.length; next += 1) {
            const node = children[next];
            if (node.type === 'thematicBreak' || node.type === 'html' || node.type === 'definition') continue;
            const final = complete || next < children.length - 1;
            // Never taken back once true: a settled block is not read again.
            const after = markdown.slice(leafOf(node).position?.end.offset ?? markdown.length);
            const sealed = final || (node.type === 'heading' ? after.includes('\n') : OPENING_ENDED.test(after));
            return pointingOfBlock(node, sealed, final);
        }
        return complete ? 0 : null;
    };

    const taken = (sealed: boolean) => {
        if (sealed) scan = { ...scan, expects: false };
    };

    const paragraph = (node: Paragraph, source: string, sealed: boolean, follows: Follows) => {
        const written = sourceOf(source, node);
        if (written.startsWith('$$')) return;
        const table = findTable(written);
        if (table) {
            for (const child of fromMarkdown(table.prose).children) {
                if (child.type === 'paragraph') paragraph(child, table.prose, true, () => 0);
            }
            taken(sealed);
            show({ kind: 'table', title: section || table.header, markdown: table.markdown });
            return;
        }
        const typedTable = sealed ? -1 : written.search(/(?:^|\n)\s*\|/);
        if (typedTable >= 0) {
            for (const child of fromMarkdown(written.slice(0, typedTable)).children) {
                if (child.type === 'paragraph') sayProse(plainText(child.children), false, follows);
            }
            return;
        }
        sayProse(plainText(node.children), sealed, follows);
        for (const image of imagesOf(node.children)) {
            show({ kind: 'image', title: image.alt || section, markdown: sourceOf(source, image) });
        }
    };

    const code = (node: Code, source: string, sealed: boolean) => {
        if (node.lang === 'openui-lang') {
            if (!sealed) return;
            const asked = programQuestions?.(node.value, node.meta) ?? [];
            script.questions.push(...asked);
            show({ kind: 'questions', title: scanSection(asked[0] ?? '') || section, markdown: sourceOf(source, node), asks: true });
            return;
        }
        if (!node.value.trim()) return;
        taken(sealed);
        const kind = DIAGRAM_LANGUAGES.has(node.lang?.toLowerCase() ?? '') ? 'diagram' : 'code';
        show({ kind, title: section || node.meta || '', markdown: sourceOf(source, node) });
    };

    const list = (node: List, sealed: boolean, follows: Follows) => {
        const items = node.children.map(blockText);
        const long = items.length > SHORT_LIST_ITEMS
            || countWords(items.join(' ')) > SHORT_LIST_WORDS
            || node.children.some((item) => item.children.some((child) => child.type !== 'paragraph'));
        if (long) show({ kind: 'list', title: section, markdown: sourceOf(markdown, node) });
        if (scan.expects) taken(sealed);
        else if (!long && sealed) {
            for (const [index, item] of items.entries()) {
                const next = items[index + 1];
                sayProse(item, true, next === undefined ? follows : () => openingPointing(next, true));
            }
        }
    };

    const walk = (node: RootContent, last: boolean, follows: Follows) => {
        if (scan.expects) heading = '';
        if (node.type === 'heading') {
            section = showHidden(readProse(plainText(node.children), true, follows).join(' ')).replaceAll('`', '');
            heading = section;
        } else if (node.type === 'paragraph') {
            const after = markdown.slice(node.position?.end.offset ?? markdown.length);
            paragraph(node, markdown, complete || !last || /\n[ \t]*\n/.test(after), follows);
        } else if (node.type === 'code') {
            code(node, markdown, complete || !last);
        } else if (node.type === 'list') {
            list(node, complete || !last, follows);
        } else if (node.type === 'blockquote') {
            const announced = scan.expects;
            for (const [index, child] of node.children.entries()) {
                if (announced) scan = { ...scan, expects: true };
                const next = node.children[index + 1];
                const final = complete || !last || index + 2 < node.children.length;
                walk(child, last && !next, !next ? follows : () => pointingOfBlock(next, final, final));
            }
        }
    };

    for (block = from; block < to; block += 1) walk(children[block], block === children.length - 1, followsBlock(block));
    return { ...script, unplaced, heading, section, scan, heldAt };
};

const scanSection = (title: string): string => showHidden(scanWhole(title).join(' ')).replaceAll('`', '');

const UNREAD: Reading = { lines: [], board: [], questions: [], more: false, unplaced: [], heading: '', section: '', scan: CLEAR_SCAN };

export const createReplyReader = () => {
    let settled = { text: '', reading: UNREAD, asks: undefined as ReplyScriptOptions['programQuestions'] };
    const memo: ScanMemo = new Map();
    return (markdown: string, options: ReplyScriptOptions): ReplyScript => {
        if (settled.asks !== options.programQuestions || !markdown.startsWith(settled.text)) {
            settled = { text: '', reading: UNREAD, asks: options.programQuestions };
        }
        const open = markdown.slice(settled.text.length);
        const { children } = fromMarkdown(open);
        const last = children.length - 1;
        const read = { ...options, memo };
        const end = Math.max(0, last);
        const reading = readBlocks(settled.reading, open, children, [0, end], read);
        // A block that still waits for what follows it is read again with it.
        const stable = reading.heldAt ?? end;
        const stableAt = children[stable]?.position?.start.offset ?? 0;
        const kept = stable === end ? reading : readBlocks(settled.reading, open, children, [0, stable], read);
        if (stableAt > 0) memo.clear();
        settled = { ...settled, text: settled.text + open.slice(0, stableAt), reading: kept };
        const { lines, board, questions, more } = readBlocks(reading, open, children, [end, children.length], read);
        return { lines, board, questions, more };
    };
};
