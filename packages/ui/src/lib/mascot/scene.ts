import type { MascotAct, MascotMood } from '@openchamber/mascots';

import { fenceReplyUiBlocks, mayHoldUiBlock } from '@/components/chat/uiBlocks/taggedBlocks';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import type { FormRequest, PermissionRequest, SessionStatus } from '@/lib/opencode/model';
import type { VoicePublications } from '@/lib/voice/conversationSpeech';

import { permissionLine, type MascotLines } from './lines';
import { createReplyReader, type ReplyScript } from './replyScript';
import { scanWhole, showHidden } from './secretScanner';
import { beatChunks } from './speechText';
import {
    currentTurn, latestText, shownCards, turnFailure, turnUsedTools,
    type ShownCard, type Turn, type TurnFailure, type TurnText,
} from './turn';
import type { MascotBeat, MascotBoardItem, MascotScene } from './types';

const WORK_LINES = 2;
const ASKED_BEATS = 3;
const ASKS = /[?？؟]["'”’)」』]*$/u;

type MascotTold = Pick<MascotScene, 'beats' | 'board'>;

const NOTHING_TOLD: MascotTold = { beats: [], board: [] };

export interface UiBlockReader {
    cards: (text: string) => string;
    questions: (code: string, meta: string | null | undefined) => string[];
}

export interface SceneInput {
    records: readonly LatestReplyRecord[];
    published?: VoicePublications;
    status: SessionStatus;
    working: boolean;
    permissions: readonly PermissionRequest[];
    forms: readonly FormRequest[];
    waiting?: readonly { id: string }[];
    quiet: boolean;
    lines: MascotLines;
    blocks?: UiBlockReader;
    read?: ReturnType<typeof createReplyReader>;
}

const askedBeats = (
    idPrefix: string, messageId: string | null, questions: readonly string[], boardId?: string,
): MascotBeat[] => questions
    .flatMap(scanWhole)
    .flatMap((sentence) => beatChunks(sentence))
    .slice(0, ASKED_BEATS)
    .map((text, index) => ({ id: `${idPrefix}:${index}`, messageId, text: showHidden(text), act: 'ask', boardId }));

const formQuestions = (form: FormRequest): string[] => {
    if (form.metadata?.kind !== 'question') return [form.title];
    const asked = (form.fields ?? []).flatMap((field) => field.description || field.title || []);
    return asked.length > 0 ? asked : [form.title];
};

const requestBeats = ({ forms, permissions, lines }: SceneInput): MascotBeat[] => {
    const [form] = forms;
    const [permission] = permissions;
    const beats = form ? askedBeats(`question:${form.id}`, null, formQuestions(form)) : [];
    if (permission) {
        beats.push({ id: `permission:${permission.id}`, messageId: null, text: permissionLine(lines, permission.action), act: 'ask' });
    }
    return beats;
};

const troubleItem = (key: string, title: string, detail: string): MascotBoardItem[] => {
    const text = detail.trim();
    return text ? [{ id: `trouble:${key}`, messageId: key, kind: 'error', title, markdown: text }] : [];
};

const stateOf = (input: SceneInput, turn: Turn, failure: TurnFailure | null): MascotTold => {
    const { status, lines } = input;
    const trouble = (id: string, line: string, detail: string): MascotTold => {
        const board = troubleItem(turn.key, line, detail);
        return { beats: [{ id, messageId: null, text: line, act: 'worry', boardId: board[0]?.id }], board };
    };
    if (status.type === 'retry') return trouble(`retry:${turn.key}:${status.message}`, lines.retry, status.message);
    if (!failure) return NOTHING_TOLD;
    if (failure.stopped) {
        return { beats: [{ id: `stopped:${turn.key}`, messageId: null, text: lines.stopped, act: 'wait' }], board: [] };
    }
    return trouble(`error:${turn.key}`, lines.error, failure.detail);
};

const cardItem = ({ messageId, part, title, waiting }: ShownCard, waits: boolean): MascotBoardItem =>
    ({ id: `page:${part.callID}`, messageId, kind: 'page', title, markdown: '', asks: waiting || waits, waits, part });

// Cards of earlier turns that still wait for an answer, oldest first. History is walked only while one is missing.
const earlierWaiting = (input: SceneInput, turn: Turn, held: ReadonlySet<string>, cards: readonly ShownCard[]): ShownCard[] => {
    const missing = new Set(held);
    for (const card of cards) missing.delete(card.part.callID);
    const found: ShownCard[] = [];
    for (let index = input.records.length - turn.records.length - 1; index >= 0 && missing.size > 0; index -= 1) {
        const inRecord = shownCards({ key: '', records: [input.records[index]] });
        found.unshift(...inRecord.filter((card) => missing.delete(card.part.callID)));
    }
    return found;
};

const cardBeats = (card: ShownCard, lines: MascotLines): MascotBeat[] => {
    const id = `page:${card.part.callID}`;
    return card.secret
        ? [{ id: `${id}:0`, messageId: null, text: lines.secret, act: 'ask', boardId: id }]
        : askedBeats(id, null, [card.title], id);
};

const workingMood = ({ records }: Turn): MascotMood => {
    const last = records.filter((record) => record.info.role === 'assistant').at(-1);
    if (!last || last.info.role !== 'assistant') return 'thinking';
    const running = last.parts.some((part) => part.type === 'tool'
        && (part.state.status === 'pending' || part.state.status === 'running'));
    if (running || last.info.finish === 'tool-calls') return 'working';
    const part = last.parts.filter((item) => item.type === 'text' || item.type === 'reasoning' || item.type === 'tool').at(-1);
    if (part?.type === 'text') return 'answering';
    return part?.type === 'tool' ? 'working' : 'thinking';
};

const spoken = (input: SceneInput, turn: Turn, reply: TurnText, mood: MascotMood): MascotTold => {
    if (!input.blocks && mayHoldUiBlock(reply.text)) return NOTHING_TOLD;
    const readReply = input.read ?? createReplyReader();
    const text = reply.cardOnly ? input.blocks?.cards(reply.text) ?? reply.text : fenceReplyUiBlocks(reply.text);
    const script: ReplyScript = readReply(text, {
        complete: reply.complete,
        programQuestions: input.blocks?.questions,
    });
    const board: MascotBoardItem[] = script.board.map((item, index) => ({
        ...item,
        id: `${reply.messageId}:board:${index}`,
        messageId: reply.messageId,
    }));
    const cards = board.filter((item) => item.kind === 'questions');
    const asked = askedBeats(`${reply.messageId}:ask`, reply.messageId, script.questions, cards[0]?.id);
    if (reply.cardOnly) return { beats: asked, board: cards };
    const beatId = (index: number) => `${reply.messageId}:${reply.partId}:${index}`;
    if (reply.work) {
        const beats: MascotBeat[] = script.lines.slice(0, WORK_LINES).map((line, index) => ({
            id: beatId(index),
            messageId: reply.messageId,
            text: line.text,
            act: mood === 'thinking' ? 'think' : index === 0 ? 'explain' : 'talk',
        }));
        return { beats: [...beats, ...asked], board: cards };
    }
    const opening: MascotAct = reply.complete && turnUsedTools(turn) ? 'heart' : 'talk';
    const beats: MascotBeat[] = script.lines.map((line, index) => {
        const item = line.board === undefined ? undefined : board[line.board];
        const act = item ? 'present' : ASKS.test(line.text) ? 'talkBoth' : index === 0 ? opening : 'explain';
        return { id: beatId(index), messageId: reply.messageId, text: line.text, act, boardId: item?.id };
    });
    const silent = beats.length === 0 && board.length > (asked.length > 0 ? cards.length : 0);
    if (script.more || (reply.complete && silent)) {
        beats.push({
            id: `${reply.messageId}:rest`,
            messageId: reply.messageId,
            text: script.more ? input.lines.rest : input.lines.board,
            act: 'talkBoth',
            boardId: beats.length === 0 ? board[0]?.id : undefined,
        });
    }
    return { beats: [...beats, ...asked], board };
};

export const buildScene = (input: SceneInput): MascotScene => {
    const turn = currentTurn(input.records);
    const reply = latestText(turn, input.published);
    const cards = shownCards(turn);
    const held = new Set(input.waiting?.map(({ id }) => id));
    const waits = (card: ShownCard) => held.has(card.part.callID);
    const pages = cards.filter((card) => waits(card) || (card.waiting && !card.secret));
    const earlier = earlierWaiting(input, turn, held, cards);
    const blocked = input.permissions.length > 0 || input.forms.length > 0;
    const failure = input.working || blocked ? null : turnFailure(turn);
    const settled = input.working ? workingMood(turn) : null;
    const told = reply && !failure ? spoken(input, turn, reply, settled ?? 'idle') : NOTHING_TOLD;
    const state = stateOf(input, turn, failure);
    const beats = [
        ...told.beats,
        ...pages.flatMap((page) => cardBeats(page, input.lines)),
        ...requestBeats(input),
        ...state.beats,
    ];

    const idleMood = (): MascotMood => {
        if (failure) return failure.stopped ? 'idle' : 'error';
        if (told.beats.some((beat) => beat.act === 'ask')) return 'asking';
        return reply && !reply.work && reply.complete ? 'done' : 'idle';
    };
    const mood: MascotMood = input.permissions.length > 0 ? 'permission'
        : input.forms.length > 0 || pages.length > 0 || earlier.length > 0 ? 'asking'
            : input.status.type === 'retry' ? 'error'
                : settled ?? idleMood();

    const shown = [...earlier, ...cards].map((card) => cardItem(card, waits(card)));
    return { mood, beats: input.quiet ? [] : beats, board: [...told.board, ...shown, ...state.board] };
};
