import React from 'react';
import type { MascotId } from '@openchamber/mascots';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { SessionErrorNotice } from '@/components/chat/SessionErrorNotice';
import type { HeldCard } from '@/hooks/useHeldBoardCards';
import type { StageBoardState, StageWorkState } from '@/hooks/useStagePieces';
import { useElementSize } from '@/hooks/useElementSize';
import { useI18n } from '@/lib/i18n';
import type { StageRoom } from '@/lib/mascot/stageRoom';
import type { SpeechPlayer, SpeechSnapshot } from '@/lib/mascot/speechPlayer';
import { latestReply, type Turn } from '@/lib/mascot/turn';
import type { MascotBeat } from '@/lib/mascot/types';
import { MascotCaption } from './MascotCaption';
import { StageBoard } from './StageBoard';
import { StageReplyActions } from './StageReplyActions';
import { StageWaiting } from './StageWaiting';
import { StageWork } from './StageWork';

export interface StageTranscript {
    open: boolean;
    show: () => void;
}

const noticeStyle = (height: number): React.CSSProperties & Record<'--stage-notice', string> => ({ '--stage-notice': `${height}px` });

export const StageFront: React.FC<{
    mascot: MascotId;
    beat: MascotBeat | null;
    speech: SpeechSnapshot;
    player: SpeechPlayer;
    turn: Turn;
    board: StageBoardState;
    held: readonly HeldCard[];
    work: StageWorkState;
    /** Null while Stage is not on screen and only the held cards are kept. */
    room: StageRoom | null;
    working: boolean;
    sessionId: string | null;
    directory: string | undefined;
    transcript: StageTranscript;
}> = ({ mascot, beat, speech, player, turn, board, held, work, room, working, sessionId, directory, transcript }) => {
    const { t } = useI18n();
    const reply = React.useMemo(() => working ? null : latestReply(turn), [turn, working]);
    const [noticeRef, notice] = useElementSize<HTMLDivElement>();
    const onBoard = room && !board.closed ? board.item : null;
    return (
        // Each place below keeps its slot when empty, so that the board is never mounted again.
        <div className="stage-front" hidden={!room} style={noticeStyle(notice?.height ?? 0)} inert={transcript.open} data-covered={transcript.open ? '' : undefined}>
            {room ? <div aria-hidden="true" className="stage-shade" /> : null}
            {room && work.list !== 'none' ? <StageWork work={work} turn={turn} working={working} place={room.list} /> : null}
            {onBoard || held.length > 0 ? (
                <StageBoard board={board} item={onBoard} held={held} sessionId={sessionId} turn={turn} streaming={working} place={room?.board ?? null} />
            ) : null}
            {room ? (
                <div className="stage-words" style={{ marginInlineStart: room.text.start, width: room.text.width }}>
                    {sessionId ? (
                        <div ref={noticeRef} className="stage-notice"><SessionErrorNotice sessionId={sessionId} directory={directory} /></div>
                    ) : null}
                    <MascotCaption
                        mascot={mascot}
                        beat={beat}
                        speech={speech}
                        player={player}
                        actions={(
                            <div className="flex items-center gap-1">
                                <StageWaiting board={board} sessionId={sessionId} directory={directory} showTranscript={transcript.show} />
                                {board.closed ? (
                                    <Button type="button" variant="ghost" size="xs" data-stage-reopen="" onClick={board.reopen}>
                                        <Icon name="table-2" className="size-3.5" />
                                        {t('mascot.action.showAgain')}
                                    </Button>
                                ) : null}
                                <Button type="button" variant="ghost" size="xs" data-stage-transcript="" onClick={transcript.show}>
                                    <Icon name="text" className="size-3.5" />
                                    {t('mascot.action.openTranscript')}
                                </Button>
                            </div>
                        )}
                    />
                    <div className="stage-foot">
                        {reply ? <StageReplyActions key={reply.messageId} turnId={turn.key} {...reply} sessionId={sessionId} directory={directory} /> : null}
                    </div>
                </div>
            ) : null}
        </div>
    );
};
