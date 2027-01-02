import React from 'react';
import type { MascotId } from '@openchamber/mascots';

import { Button } from '@/components/ui/button';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { useSpeechSnapshot } from '@/hooks/useColumnMascot';
import { useHeldBoardCards } from '@/hooks/useHeldBoardCards';
import { useMascotAct } from '@/hooks/useMascotAct';
import { useMascotRoom } from '@/hooks/useMascotRoom';
import { useMascotView, type LoadMascots } from '@/hooks/useMascotView';
import { useStageBoard, useStageWork } from '@/hooks/useStagePieces';
import { useSceneMark, useTranscriptCovers } from '@/hooks/useStageScene';
import { useStagePresence } from '@/hooks/useStageTranscript';
import { useWindowShown } from '@/hooks/useWindowShown';
import { useI18n } from '@/lib/i18n';
import { dockedHeight, type MascotCaptionBox, type MascotFigure } from '@/lib/mascot/mascotRoom';
import type { SpeechPlayer } from '@/lib/mascot/speechPlayer';
import type { Turn } from '@/lib/mascot/turn';
import type { ChatPresence, MascotScene } from '@/lib/mascot/types';
import { MascotCaption } from './MascotCaption';
import { StageFront, type StageTranscript } from './StageFront';

export interface MascotPlace {
    draft: boolean;
    expanded: boolean;
    onScreen: boolean;
    transcript: StageTranscript;
    onStage: (onStage: boolean) => void;
}

interface MascotLayerProps extends MascotPlace {
    presence: ChatPresence;
    mascot: MascotId;
    scene: MascotScene;
    turn: Turn;
    player: SpeechPlayer;
    working: boolean;
    sessionId: string | null;
    directory: string | undefined;
    load?: LoadMascots;
}

const SHELF_UNDER = 28;
const LIGHT_HINT = { claude: 0.16, astra: 0.07, whale: 0.08 } as const satisfies Record<MascotId, number>;

const bottomOf = (bottom: number | 'composer') => bottom === 'composer' ? 'var(--mascot-dock)' : `${bottom}px`;

const dockStyle = (panel: number): React.CSSProperties & Record<'--mascot-dock', string> =>
    ({ '--mascot-dock': `calc(var(--chat-composer-inset, 0px) + ${panel}px)` });

const figureStyle = ({ start, width, height, bottom }: MascotFigure): React.CSSProperties =>
    ({ insetInlineStart: start, bottom: bottomOf(bottom), width, height });

const captionStyle = ({ start, width, bottom, lift, maxHeight }: MascotCaptionBox): React.CSSProperties =>
    ({ insetInlineStart: start, bottom: `calc(${bottomOf(bottom)} + ${lift}px)`, width, maxHeight });

export const MascotLayer: React.FC<MascotLayerProps> = ({
    presence, mascot, scene, turn, player, working, sessionId, directory, draft, expanded, onScreen, transcript, onStage, load,
}) => {
    const { t, direction } = useI18n();
    const layerRef = React.useRef<HTMLDivElement>(null);
    const canvasRef = React.useRef<HTMLCanvasElement>(null);
    const speech = useSpeechSnapshot(player);
    const { beat, playing } = speech;
    const said = beat && (playing || scene.beats.some((item) => item.id === beat.id)) ? beat : null;
    const board = useStageBoard(scene, turn, speech, working, sessionId);
    const work = useStageWork(turn, working);
    const { room, panel } = useMascotRoom(layerRef, {
        draft,
        expanded,
        speaking: said !== null,
        stage: presence === 'stage' ? { board: board.item !== null && !board.closed, list: work.list } : null,
    });
    const { kind, figure, caption, shelf, stage } = room;
    const standsOnStage = kind === 'stage';
    useStagePresence(standsOnStage, onStage);
    const open = standsOnStage && transcript.open;
    const stageShown = stage && !draft ? stage : null;
    const held = useHeldBoardCards({
        shown: stageShown && !board.closed ? board.item : null, items: scene.board, sessionId,
    });
    const covered = useTranscriptCovers(open);
    const docked = dockedHeight(room, said !== null);
    const light = useThemeSystem().currentTheme.metadata.variant === 'light';
    const layout = React.useMemo(
        () => figure && light ? { ...figure.layout, hint: LIGHT_HINT[mascot] } : figure?.layout ?? null,
        [figure, light, mascot],
    );
    const [arrived, setArrived] = React.useState<MascotId | null>(null);
    const wanted = useMascotAct(layerRef, {
        mood: scene.mood,
        spoken: said && playing && !speech.paused ? said.act : null,
        arrived,
    });
    const boardShown = standsOnStage && board.item !== null && !board.closed;
    const pointsAway = direction === 'rtl' && (wanted === 'present' || (wanted === 'ask' && boardShown));
    const act = pointsAway ? 'heart' : wanted;
    const windowShown = useWindowShown();
    const { state, retry } = useMascotView(canvasRef, {
        mascot, layout, paused: !onScreen || covered || !windowShown, mood: scene.mood, act, player, onArrive: setArrived, load,
    });

    const inScene = standsOnStage && !open && (state === 'loading' || state === 'shown');
    useSceneMark(layerRef, inScene ? mascot : null);

    return (
        <div
            ref={layerRef}
            data-mascot-layer={kind}
            data-mascot={mascot}
            data-transcript={open ? 'open' : undefined}
            className="mascot-layer"
            style={{ ...dockStyle(panel), width: standsOnStage ? figure?.width : undefined }}
        >
            {shelf && docked > 0 ? (
                <div className="mascot-shelf" style={{ insetInlineStart: shelf.start, width: shelf.width, height: docked + SHELF_UNDER }} />
            ) : null}
            <canvas
                ref={canvasRef}
                aria-hidden="true"
                data-mascot-canvas={state}
                className="mascot-canvas"
                hidden={!figure || state === 'failed'}
                style={figure ? figureStyle(figure) : undefined}
            />
            {figure && state !== 'shown' && !open ? (
                <div
                    role="status"
                    data-mascot-status={state}
                    className="mascot-status typography-meta"
                    style={stage
                        ? { insetInlineStart: stage.text.start, width: stage.text.width, bottom: '50%' }
                        : { ...figureStyle(figure), height: undefined }}
                >
                    {t(state === 'loading' ? 'mascot.status.loading' : state === 'failed' ? 'mascot.status.unavailable' : 'mascot.status.paused')}
                    {state === 'failed' ? (
                        <Button type="button" variant="ghost" size="xs" onClick={retry}>{t('chat.container.sessionLoadError.retry')}</Button>
                    ) : null}
                </div>
            ) : null}
            {stage && draft ? (
                <div aria-hidden="true" className="stage-welcome" style={{ insetInlineStart: stage.text.start, width: stage.text.width }} />
            ) : null}
            {stageShown || held.length > 0 ? (
                <StageFront
                    mascot={mascot}
                    beat={said}
                    speech={speech}
                    player={player}
                    turn={turn}
                    board={board}
                    held={held}
                    work={work}
                    room={stageShown}
                    working={working}
                    sessionId={sessionId}
                    directory={directory}
                    transcript={transcript}
                />
            ) : null}
            {said && caption ? (
                <MascotCaption mascot={mascot} beat={said} speech={speech} player={player} style={captionStyle(caption)} />
            ) : null}
        </div>
    );
};
