import type { Code, List, Paragraph, PhrasingContent, RootContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';

import { CLEAR_SCAN, scanBlock, scanWhole, showHidden, type ScanMemo, type ScanState } from './secretScanner';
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

// What the scanner reads: code spans keep their marks, a mark still unclosed stays, and lines stay lines.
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
}

const readBlocks = (
    before: Reading, markdown: string, children: readonly RootContent[], endsAt: number, { complete, programQuestions, memo }: ReadOptions,
): Reading => {
    const script: ReplyScript = {
        lines: before.lines.map((line) => ({ ...line })), board: [...before.board], questions: [...before.questions], more: before.more,
    };
    const unplaced = [...before.unplaced];
    let { heading, section, scan } = before;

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

    // Returns what may be said of the block. It is read even when nothing of it is said, for what it leaves open.
    const readProse = (text: string, sealed: boolean): string[] => {
        const read = scanBlock(scan, text, { sealed, memo });
        scan = read.state;
        return read.sentences;
    };

    const sayProse = (text: string, sealed: boolean) => {
        // Once the lines are full nothing more is said, so nothing more needs reading.
        if (!script.more) readProse(text, sealed).forEach(say);
    };

    // A table, a list or code on the board is the value that was announced.
    const taken = (sealed: boolean) => {
        if (sealed) scan = { ...scan, expects: false };
    };

    const paragraph = (node: Paragraph, source: string, sealed: boolean) => {
        const written = sourceOf(source, node);
        if (written.startsWith('$$')) return;
        const table = findTable(written);
        if (table) {
            for (const child of fromMarkdown(table.prose).children) {
                if (child.type === 'paragraph') paragraph(child, table.prose, true);
            }
            taken(sealed);
            show({ kind: 'table', title: section || table.header, markdown: table.markdown });
            return;
        }
        const typedTable = sealed ? -1 : written.search(/(?:^|\n)\s*\|/);
        if (typedTable >= 0) {
            for (const child of fromMarkdown(written.slice(0, typedTable)).children) {
                if (child.type === 'paragraph') sayProse(plainText(child.children), false);
            }
            return;
        }
        sayProse(plainText(node.children), sealed);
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

    const list = (node: List, sealed: boolean) => {
        const items = node.children.map(blockText);
        const long = items.length > SHORT_LIST_ITEMS
            || countWords(items.join(' ')) > SHORT_LIST_WORDS
            || node.children.some((item) => item.children.some((child) => child.type !== 'paragraph'));
        if (long) show({ kind: 'list', title: section, markdown: sourceOf(markdown, node) });
        // A list that was announced is the value, all of it.
        if (scan.expects) taken(sealed);
        else if (!long && sealed) for (const item of items) sayProse(item, true);
    };

    const block = (node: RootContent, last: boolean) => {
        if (scan.expects) heading = '';
        if (node.type === 'heading') {
            section = showHidden(readProse(plainText(node.children), true).join(' ')).replaceAll('`', '');
            heading = section;
        } else if (node.type === 'paragraph') {
            const after = markdown.slice(node.position?.end.offset ?? markdown.length);
            paragraph(node, markdown, complete || !last || /\n[ \t]*\n/.test(after));
        } else if (node.type === 'code') {
            code(node, markdown, complete || !last);
        } else if (node.type === 'list') {
            list(node, complete || !last);
        } else if (node.type === 'blockquote') {
            const announced = scan.expects;
            for (const [index, child] of node.children.entries()) {
                if (announced) scan = { ...scan, expects: true };
                block(child, last && index === node.children.length - 1);
            }
        }
    };

    for (const [index, child] of children.entries()) block(child, index === endsAt);
    return { ...script, unplaced, heading, section, scan };
};

// A title that is not said, with the same things hidden.
const scanSection = (title: string): string => showHidden(scanWhole(title).join(' ')).replaceAll('`', '');

const UNREAD: Reading = { lines: [], board: [], questions: [], more: false, unplaced: [], heading: '', section: '', scan: CLEAR_SCAN };

export const createReplyReader = () => {
    let settled = { text: '', reading: UNREAD, asks: undefined as ReplyScriptOptions['programQuestions'] };
    // Sentences of the block still being written, so each is read once however often it grows.
    const memo: ScanMemo = new Map();
    return (markdown: string, options: ReplyScriptOptions): ReplyScript => {
        if (settled.asks !== options.programQuestions || !markdown.startsWith(settled.text)) {
            settled = { text: '', reading: UNREAD, asks: options.programQuestions };
        }
        const open = markdown.slice(settled.text.length);
        const { children } = fromMarkdown(open);
        const last = children.length - 1;
        const read = { ...options, memo };
        const reading = readBlocks(settled.reading, open, children.slice(0, last), last, read);
        const lastAt = children[last]?.position?.start.offset ?? 0;
        if (lastAt > 0) memo.clear();
        settled = { ...settled, text: settled.text + open.slice(0, lastAt), reading };
        const { lines, board, questions, more } = readBlocks(reading, open, children.slice(last), 0, read);
        return { lines, board, questions, more };
    };
};
