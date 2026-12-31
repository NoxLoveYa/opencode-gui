import { isLeadProjection } from '@/lib/leadConversation';
import { isStoppedTurnError, readErrorDetail } from '@/lib/messages/assistantError';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import { flattenAssistantTextParts } from '@/lib/messages/messageText';
import type { TextPart, ToolPart } from '@/lib/opencode/model';
import { scriptCards } from '@/lib/opencode/script-cards';
import { isShownInPlace, renderedPage } from '@/lib/opencode/tools';
import type { VoicePublications } from '@/lib/voice/conversationSpeech';

export interface Turn {
    key: string;
    records: readonly LatestReplyRecord[];
}

export interface TurnText {
    messageId: string;
    partId: string;
    text: string;
    work: boolean;
    complete: boolean;
    cardOnly: boolean;
}

export interface TurnFailure {
    stopped: boolean;
    detail: string;
}

export const currentTurn = (records: readonly LatestReplyRecord[]): Turn => {
    for (let index = records.length - 1; index >= 0; index -= 1) {
        const { info } = records[index];
        if (info.role === 'user' && !info.pending) return { key: info.id, records: records.slice(index + 1) };
    }
    return { key: records[0]?.info.id ?? '', records };
};

const spokenPart = (part: LatestReplyRecord['parts'][number]): part is TextPart =>
    part.type === 'text' && part.text.trim().length > 0;

const lastIndexWhere = <T>(items: readonly T[], matches: (item: T) => boolean): number =>
    items.reduce((found, item, index) => (matches(item) ? index : found), -1);

export const latestText = ({ records }: Turn, published?: VoicePublications): TurnText | null => {
    for (let index = records.length - 1; index >= 0; index -= 1) {
        const { info, parts } = records[index];
        if (info.role !== 'assistant') continue;
        const end = lastIndexWhere(parts, spokenPart);
        if (end < 0) continue;
        const start = lastIndexWhere(parts.slice(0, end), (part) => part.type === 'tool') + 1;
        const texts = parts.slice(start, end + 1).filter(spokenPart);
        return {
            messageId: info.id,
            partId: texts[0].id,
            text: texts.map((part) => part.text).join('\n\n'),
            work: info.finish === 'tool-calls' || parts.slice(end + 1).some((part) => part.type === 'tool'),
            // A tool call after the text ends it, and what she holds back for a next sentence is said at once.
            complete: info.time.completed !== undefined || texts.at(-1)?.time?.end !== undefined || parts.slice(end + 1).some((part) => part.type === 'tool'),
            cardOnly: isLeadProjection(info) && published?.[info.id] !== true,
        };
    }
    return null;
};

export const latestReply = ({ records }: Turn): { messageId: string; text: string } | null => {
    const record = records.filter(({ info, parts }) => info.role === 'assistant' && parts.some(spokenPart)).at(-1);
    return record ? { messageId: record.info.id, text: flattenAssistantTextParts(record.parts.filter(spokenPart)) } : null;
};

export const turnUsedTools = ({ records }: Turn): boolean =>
    records.some((record) => record.parts.some((part) => part.type === 'tool'));

export interface ShownCard {
    messageId: string;
    part: ToolPart;
    title: string;
    waiting: boolean;
    secret: boolean;
}

const cardsOf = (part: ToolPart): readonly ToolPart[] => isShownInPlace(part.tool, part.state) ? [part] : scriptCards(part);

export const shownCards = ({ records }: Turn): ShownCard[] => records.flatMap((record) => (
    record.parts.flatMap((part) => part.type === 'tool' ? cardsOf(part).map((card) => {
        const page = renderedPage(card.tool, card.state);
        return {
            messageId: record.info.id,
            part: card,
            title: page?.title ?? '',
            waiting: page?.ask.kind === 'waiting' || page?.ask.kind === 'later',
            secret: card.tool === 'openchamber_secret',
        };
    }) : [])
));

export const turnFailure = ({ records }: Turn): TurnFailure | null => {
    let ended: TurnFailure | null = null;
    for (let index = records.length - 1; index >= 0; index -= 1) {
        const { info } = records[index];
        if (info.role === 'idle') {
            if (info.outcome === 'interrupted') return { stopped: true, detail: '' };
            if (info.outcome === 'failed') ended = { stopped: false, detail: readErrorDetail(info.error)?.detail ?? '' };
        } else if (info.role === 'assistant') {
            const error = readErrorDetail(info.error);
            if (error) return { stopped: isStoppedTurnError(error.name, error.detail), detail: error.detail };
            return ended;
        }
    }
    return ended;
};
