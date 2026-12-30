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
import type { ToolPart } from '@/lib/opencode/model';
import { hasMcpAppViews } from '@/lib/opencode/mcp-apps';
import type { HeldCard } from '@/hooks/useHeldBoardCards';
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

const BoardCard: React.FC<{ part: ToolPart }> = ({ part }) => {
    const { dialog, onShowPopup } = useStagePopup();
    return (
        <>
            <ShownToolCard part={part} onShowPopup={onShowPopup} />
            {hasMcpAppViews(part) ? <McpAppViews part={part} /> : null}
            {dialog}
        </>
    );
};

const BoardContent: React.FC<{ item: MascotBoardItem; turn: Turn; streaming: boolean }> = ({ item, turn, streaming }) => {
    const guestLinks = useGuestLinkRules();
    const inlineWidgets = useGuestInlineWidgetRules();
    const { dialog, onShowPopup } = useStagePopup();
    if (item.kind === 'page') {
        const card = shownCards(turn).find(({ part }) => `page:${part.callID}` === item.id);
        return card ? <BoardCard part={card.part} /> : null;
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
    /** The item on screen, or null while the board is out of sight and only keeps its cards. */
    item: MascotBoardItem | null;
    held: readonly HeldCard[];
    sessionId: string | null;
    turn: Turn;
    streaming: boolean;
    place: StageRoom['board'] | null;
}> = ({ board, item, held, sessionId, turn, streaming, place }) => {
    const { t } = useI18n();
    const sectionRef = React.useRef<HTMLElement>(null);
    const at = item ? board.items.indexOf(item) : -1;
    const name = t('mascot.board.title');
    const step = (by: number) => board.pick(board.items[at + by].id);
    const engage = item ? () => board.engage(item.id) : undefined;
    const isHeld = item !== null && held.some((card) => card.sessionId === sessionId && card.item.id === item.id);
    // A click inside a frame reaches nothing here; the window losing focus to it does.
    const engageRef = React.useRef(engage);
    engageRef.current = engage;
    React.useEffect(() => {
        const onBlur = () => {
            if (sectionRef.current?.contains(document.activeElement)) engageRef.current?.();
        };
        window.addEventListener('blur', onBlur);
        return () => window.removeEventListener('blur', onBlur);
    }, []);
    const bodyOf = (shown: MascotBoardItem) => ({
        tabIndex: 0,
        role: 'region',
        'aria-label': shown.title || name,
        className: cn('stage-board__body chat-message-text select-text', shown.kind === 'page' && 'stage-board__page'),
    });
    return (
        <section
            ref={sectionRef}
            aria-label={name}
            data-stage-board={item?.kind ?? ''}
            data-sheet={place?.sheet ? '' : undefined}
            data-clear={place?.clear ? '' : undefined}
            hidden={item === null}
            className="stage-card stage-board"
            style={place ? { insetInlineStart: place.start, width: place.width, ...topStyle(place.top) } : undefined}
            onPointerDownCapture={engage}
            onFocusCapture={engage}
        >
            {item ? (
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
            ) : null}
            {held.map((card) => {
                const current = card.sessionId === sessionId && card.item.id === item?.id;
                return (
                    <div key={card.key} {...bodyOf(card.item)} hidden={!current} data-held-card={card.item.id}>
                        <BoardCard part={card.part} />
                    </div>
                );
            })}
            {item && !isHeld ? (
                <div key={item.id} {...bodyOf(item)}>
                    <BoardContent item={item} turn={turn} streaming={streaming && at === board.items.length - 1} />
                </div>
            ) : null}
        </section>
    );
};
