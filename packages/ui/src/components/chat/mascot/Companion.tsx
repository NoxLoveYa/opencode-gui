import React from 'react';
import type { MascotId } from '@openchamber/mascots';

import { Button } from '@/components/ui/button';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { useSpeechSnapshot } from '@/hooks/useColumnMascot';
import { useMascotAct } from '@/hooks/useMascotAct';
import { useMascotRoom } from '@/hooks/useMascotRoom';
import { useMascotView, type LoadMascots } from '@/hooks/useMascotView';
import { useI18n } from '@/lib/i18n';
import { dockedHeight, type MascotCaptionBox, type MascotFigure } from '@/lib/mascot/mascotRoom';
import type { SpeechPlayer } from '@/lib/mascot/speechPlayer';
import type { MascotScene } from '@/lib/mascot/types';
import { MascotCaption } from './MascotCaption';

export interface MascotPlace {
    draft: boolean;
    expanded: boolean;
    onScreen: boolean;
}

const SHELF_UNDER = 28;
const LIGHT_HINT = { claude: 0.16, astra: 0.07, whale: 0.08 } as const satisfies Record<MascotId, number>;

const bottomOf = (bottom: number | 'composer') => bottom === 'composer' ? 'var(--mascot-dock)' : `${bottom}px`;

const dockStyle = (panel: number): React.CSSProperties & Record<'--mascot-dock', string> =>
    ({ '--mascot-dock': `calc(var(--chat-composer-inset, 0px) + ${panel}px)` });

const figureStyle = ({ start, width, height, bottom }: MascotFigure): React.CSSProperties =>
    ({ insetInlineStart: start, bottom: bottomOf(bottom), width, height });

const captionStyle = ({ start, width, bottom, maxHeight }: MascotCaptionBox): React.CSSProperties =>
    ({ insetInlineStart: start, bottom: bottomOf(bottom), width, maxHeight });

export const Companion: React.FC<MascotPlace & { mascot: MascotId; scene: MascotScene; player: SpeechPlayer; load?: LoadMascots }> = ({
    mascot, scene, player, draft, expanded, onScreen, load,
}) => {
    const { t } = useI18n();
    const layerRef = React.useRef<HTMLDivElement>(null);
    const canvasRef = React.useRef<HTMLCanvasElement>(null);
    const speech = useSpeechSnapshot(player);
    const { beat, playing } = speech;
    const said = beat && (playing || scene.beats.some((item) => item.id === beat.id)) ? beat : null;
    const { room, panel } = useMascotRoom(layerRef, { draft, expanded, speaking: said !== null });
    const { kind, figure, caption, shelf } = room;
    const docked = dockedHeight(room, said !== null);
    const light = useThemeSystem().currentTheme.metadata.variant === 'light';
    const layout = React.useMemo(
        () => figure && light ? { ...figure.layout, hint: LIGHT_HINT[mascot] } : figure?.layout ?? null,
        [figure, light, mascot],
    );
    const [arrived, setArrived] = React.useState<MascotId | null>(null);
    const act = useMascotAct(layerRef, {
        mood: scene.mood,
        spoken: said && playing && !speech.paused ? said.act : null,
        arrived,
    });
    const { state, retry } = useMascotView(canvasRef, {
        mascot, layout, paused: !onScreen, mood: scene.mood, act, player, onArrive: setArrived, load,
    });

    return (
        <div ref={layerRef} data-mascot-layer={kind} className="mascot-layer" style={dockStyle(panel)}>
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
            {figure && state !== 'shown' ? (
                <div role="status" data-mascot-status={state} className="mascot-status typography-meta" style={{ ...figureStyle(figure), height: undefined }}>
                    {t(state === 'loading' ? 'mascot.status.loading' : state === 'failed' ? 'mascot.status.unavailable' : 'mascot.status.paused')}
                    {state === 'failed' ? (
                        <Button type="button" variant="ghost" size="xs" onClick={retry}>{t('chat.container.sessionLoadError.retry')}</Button>
                    ) : null}
                </div>
            ) : null}
            {said && caption ? (
                <MascotCaption mascot={mascot} beat={said} speech={speech} player={player} style={captionStyle(caption)} />
            ) : null}
        </div>
    );
};
