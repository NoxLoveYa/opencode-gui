import React from 'react';

import { Icon } from '@/components/icon/Icon';
import type { IconName } from '@/components/icon/icons';
import { Button } from '@/components/ui/button';
import { HoverTooltip } from '@/components/ui/row-tooltip';
import { MarkdownRenderer } from '@/components/chat/MarkdownRenderer';
import { LongErrorText } from '@/components/chat/LongErrorText';
import { McpAppViews } from '@/components/chat/message/parts/McpAppViews';
import { ShownToolCard } from '@/components/chat/message/parts/ShownToolCard';
import { useGuestInlineWidgetRules } from '@/lib/guests/inline-widgets';
import { useGuestLinkRules } from '@/lib/guests/links';
import { useI18n } from '@/lib/i18n';
import type { StageRoom } from '@/lib/mascot/stageRoom';
import { shownCards, type Turn } from '@/lib/mascot/turn';
import type { MascotBoardItem } from '@/lib/mascot/types';
import { hasMcpAppViews } from '@/lib/opencode/mcp-apps';
import type { StageBoardState } from '@/hooks/useStagePieces';
import { cn } from '@/lib/utils';
import { useStagePopup } from './useStagePopup';

const BoardButton: React.FC<{ icon: IconName; label: string; disabled?: boolean; onClick: () => void }> = ({ icon, label, disabled, onClick }) => (
    <HoverTooltip label={label}>
        <Button
            type="button"
            variant="ghost"
            size="xs"
            className="size-7 px-0 text-muted-foreground hover:text-foreground"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
        >
            <Icon name={icon} className="size-4 rtl:-scale-x-100" />
        </Button>
    </HoverTooltip>
);

const topStyle = (top: number): React.CSSProperties & Record<'--stage-top', string> => ({ top, '--stage-top': `${top}px` });

const BoardContent: React.FC<{ item: MascotBoardItem; turn: Turn; streaming: boolean }> = ({ item, turn, streaming }) => {
    const guestLinks = useGuestLinkRules();
    const inlineWidgets = useGuestInlineWidgetRules();
    const { dialog, onShowPopup } = useStagePopup();
    if (item.kind === 'page') {
        const card = shownCards(turn).find(({ part }) => `page:${part.callID}` === item.id);
        if (!card) return null;
        return (
            <>
                <ShownToolCard part={card.part} onShowPopup={onShowPopup} />
                {hasMcpAppViews(card.part) ? <McpAppViews part={card.part} /> : null}
                {dialog}
            </>
        );
    }
    if (item.kind === 'error') {
        return (
            <LongErrorText text={item.markdown}>
                {(text) => <p className="typography-ui-label whitespace-pre-wrap break-words text-foreground select-text">{text}</p>}
            </LongErrorText>
        );
    }
    const part = turn.records.find((record) => record.info.id === item.messageId)?.parts.filter((entry) => entry.type === 'text').at(-1);
    return (
        <>
            <MarkdownRenderer
                content={item.markdown}
                part={part}
                messageId={item.messageId}
                isAnimated={false}
                isStreaming={streaming}
                onShowPopup={onShowPopup}
                guestLinks={guestLinks}
                inlineWidgets={inlineWidgets}
            />
            {dialog}
        </>
    );
};

export const StageBoard: React.FC<{
    board: StageBoardState;
    item: MascotBoardItem;
    turn: Turn;
    streaming: boolean;
    place: StageRoom['board'];
}> = ({ board, item, turn, streaming, place }) => {
    const { t } = useI18n();
    const at = board.items.indexOf(item);
    const name = t('mascot.board.title');
    const step = (by: number) => board.pick(board.items[at + by].id);
    return (
        <section
            aria-label={name}
            data-stage-board={item.kind}
            data-sheet={place.sheet ? '' : undefined}
            data-clear={place.clear ? '' : undefined}
            className="stage-card stage-board"
            style={{ insetInlineStart: place.start, width: place.width, ...topStyle(place.top) }}
        >
            <header className="flex min-h-10 shrink-0 items-center gap-0.5 ps-4 pe-1.5">
                <h2 dir="auto" className="min-w-0 flex-1 truncate typography-ui-label font-medium text-foreground">{item.title || name}</h2>
                {board.items.length > 1 ? (
                    <>
                        <span className="px-1 typography-meta tabular-nums text-muted-foreground">{at + 1}/{board.items.length}</span>
                        <BoardButton icon="arrow-left-s" label={t('mascot.board.previous')} disabled={at <= 0} onClick={() => step(-1)} />
                        <BoardButton icon="arrow-right-s" label={t('mascot.board.next')} disabled={at >= board.items.length - 1} onClick={() => step(1)} />
                    </>
                ) : null}
                <BoardButton icon="close" label={t('mascot.board.close')} onClick={board.close} />
            </header>
            <div
                key={item.id}
                tabIndex={0}
                role="region"
                aria-label={item.title || name}
                className={cn('stage-board__body chat-message-text select-text', item.kind === 'page' && 'stage-board__page')}
            >
                <BoardContent item={item} turn={turn} streaming={streaming && at === board.items.length - 1} />
            </div>
        </section>
    );
};
