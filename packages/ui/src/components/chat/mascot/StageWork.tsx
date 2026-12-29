import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { activityDescription } from '@/components/chat/components/activityDescription';
import type { ChatMessageEntry } from '@/components/chat/lib/turns/types';
import { McpAppViews } from '@/components/chat/message/parts/McpAppViews';
import { StaticToolRow } from '@/components/chat/message/parts/ProgressiveGroup';
import ToolPart from '@/components/chat/message/parts/ToolPart';
import { isExpandableTool } from '@/components/chat/message/parts/toolRenderUtils';
import type { ToolPopupContent } from '@/components/chat/message/types';
import type { StageWorkState } from '@/hooks/useStagePieces';
import { useI18n } from '@/lib/i18n';
import type { StageRoom } from '@/lib/mascot/stageRoom';
import type { Turn } from '@/lib/mascot/turn';
import type { ToolPart as ToolCall } from '@/lib/opencode/model';
import { hasMcpAppViews } from '@/lib/opencode/mcp-apps';
import { useStagePopup } from './useStagePopup';

const MOST_ROWS = 24;
const NEAR_END = 60;

const WorkRow = React.memo(function WorkRow({ part, expanded, onToggle, onShowPopup }: {
    part: ToolCall;
    expanded: boolean;
    onToggle: (partId: string) => void;
    onShowPopup: ((content: ToolPopupContent) => void) | undefined;
}) {
    const activities = React.useMemo(() => [
        { id: part.id, turnId: '', messageId: part.messageID, partIndex: 0, part, kind: 'tool' as const },
    ], [part]);
    const row = isExpandableTool(part.tool) ? (
        <ToolPart part={part} isExpanded={expanded} onToggle={onToggle} isMobile={false} onShowPopup={onShowPopup} animateTailText={false} />
    ) : <StaticToolRow toolName={part.tool.toLowerCase()} activities={activities} animateTailText={false} />;
    return <>{row}{hasMcpAppViews(part) ? <McpAppViews part={part} /> : null}</>;
});

const useFollowedEnd = (parts: readonly ToolCall[], open: boolean) => {
    const listRef = React.useRef<HTMLDivElement>(null);
    const atEndRef = React.useRef(true);
    React.useLayoutEffect(() => {
        const list = listRef.current;
        if (open && list && atEndRef.current) list.scrollTop = list.scrollHeight;
    }, [parts.length, open]);
    const onScroll = (event: React.UIEvent<HTMLDivElement>) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        atEndRef.current = scrollHeight - scrollTop - clientHeight < NEAR_END;
    };
    return { listRef, onScroll };
};

export const StageWork: React.FC<{
    work: StageWorkState;
    turn: Turn;
    working: boolean;
    place: StageRoom['list'];
}> = ({ work, turn, working, place }) => {
    const { t } = useI18n();
    const { parts, expanded, fold, toggle } = work;
    const { open } = place;
    const [whole, setWhole] = React.useState<string | null>(null);
    const { dialog, onShowPopup } = useStagePopup();
    const { listRef, onScroll } = useFollowedEnd(parts, open);
    const shown = whole === turn.key ? parts : parts.slice(-MOST_ROWS);
    const summary = React.useMemo(() => {
        const messages: ChatMessageEntry[] = [...turn.records];
        const { files, phrases } = activityDescription(messages, parts, t);
        const changed = files > 0 ? [t(files === 1 ? 'chat.liveActivity.changedFile' : 'chat.liveActivity.changedFiles', { count: files })] : [];
        return [...changed, ...phrases.map((phrase) => phrase.text)].join(', ');
    }, [turn, parts, t]);
    const listId = React.useId();
    return (
        <section
            data-stage-work={open ? 'open' : 'folded'}
            data-corner={place.corner ? '' : undefined}
            className="stage-card stage-work"
            style={{ insetInlineStart: place.start, width: open ? place.width : undefined, maxWidth: place.width }}
        >
            <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                onClick={() => fold(!open)}
                className="flex min-h-9 w-full shrink-0 items-center gap-2 rounded-[inherit] px-3 text-start text-muted-foreground hover:text-foreground"
            >
                {working ? <Spinner className="size-3.5 shrink-0" /> : <Icon name="stack" className="size-3.5 shrink-0" />}
                <span className="min-w-0 flex-1 truncate typography-meta">{summary || t('chat.liveActivity.working')}</span>
                <Icon name={open ? 'arrow-down-s' : 'arrow-up-s'} className="size-4 shrink-0" />
            </button>
            {open ? (
                <div ref={listRef} id={listId} onScroll={onScroll} tabIndex={0} role="region" aria-label={summary} className="stage-work__rows">
                    {shown.length < parts.length ? (
                        <Button type="button" variant="ghost" size="xs" onClick={() => setWhole(turn.key)}>
                            {t('chat.activityGroup.showEarlier', { count: parts.length - shown.length })}
                        </Button>
                    ) : null}
                    {shown.map((part) => (
                        <WorkRow key={part.id} part={part} expanded={expanded.has(part.id)} onToggle={toggle} onShowPopup={onShowPopup} />
                    ))}
                </div>
            ) : null}
            {dialog}
        </section>
    );
};
