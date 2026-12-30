import React from 'react';
import type { MascotId } from '@openchamber/mascots';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { SessionErrorNotice } from '@/components/chat/SessionErrorNotice';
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
    work: StageWorkState;
    room: StageRoom;
    working: boolean;
    sessionId: string | null;
    directory: string | undefined;
    transcript: StageTranscript;
}> = ({ mascot, beat, speech, player, turn, board, work, room, working, sessionId, directory, transcript }) => {
    const { t } = useI18n();
    const reply = React.useMemo(() => working ? null : latestReply(turn), [turn, working]);
    const [noticeRef, notice] = useElementSize<HTMLDivElement>();
    return (
        <div className="stage-front" style={noticeStyle(notice?.height ?? 0)} inert={transcript.open} data-covered={transcript.open ? '' : undefined}>
            <div aria-hidden="true" className="stage-shade" />
            {work.list === 'none' ? null : <StageWork work={work} turn={turn} working={working} place={room.list} />}
            {board.item && !board.closed ? (
                <StageBoard board={board} item={board.item} turn={turn} streaming={working} place={room.board} />
            ) : null}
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
        </div>
    );
};
