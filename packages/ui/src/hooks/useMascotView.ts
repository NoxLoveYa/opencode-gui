import React from 'react';
import type { MascotAct, MascotId, MascotLayout, MascotMood, MascotView } from '@openchamber/mascots';

import { importWithChunkRecovery } from '@/lib/chunkLoadRecovery';
import { prefersReducedMotion } from '@/lib/layoutAnimation';
import { registerMascotPrepare } from '@/lib/mascot/prepareMascot';
import type { SpeechPlayer } from '@/lib/mascot/speechPlayer';
import { onEachFrame } from '@/lib/timing/onEachFrame';

const OFF: MascotLayout = { kind: 'off', width: 1, height: 1, scale: 1, x: 0, crown: 0 };
const loadMascots = () => import('@openchamber/mascots');

const GLIDE_MS = 420;

const glides = (from: MascotLayout, to: MascotLayout): boolean => from.kind === 'stage' && to.kind === 'stage'
    && from.width === to.width && from.height === to.height && (from.scale !== to.scale || from.crown !== to.crown);

const between = (from: MascotLayout, to: MascotLayout, part: number): MascotLayout => {
    const eased = part * part * (3 - 2 * part);
    return {
        ...to,
        scale: from.scale + (to.scale - from.scale) * eased,
        crown: from.crown + (to.crown - from.crown) * eased,
    };
};

export type LoadMascots = () => Promise<Pick<Awaited<ReturnType<typeof loadMascots>>, 'createMascotView'>>;
type MascotViewState = 'loading' | 'shown' | 'suspended' | 'failed';

interface MascotViewInput {
    mascot: MascotId;
    layout: MascotLayout | null;
    paused: boolean;
    mood: MascotMood;
    act: MascotAct;
    player: SpeechPlayer;
    onArrive: (id: MascotId | null) => void;
    load?: LoadMascots;
}

export const useMascotView = (
    canvasRef: React.RefObject<HTMLCanvasElement | null>,
    { mascot, layout, paused, mood, act, player, onArrive, load = loadMascots }: MascotViewInput,
) => {
    const [view, setView] = React.useState<MascotView | null>(null);
    const [state, setState] = React.useState<MascotViewState>('loading');
    const [attempt, setAttempt] = React.useState(0);
    const [wanted, setWanted] = React.useState(false);
    if (layout && !wanted) setWanted(true);

    React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!wanted || !canvas) return;
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let live = true;
        let opened: MascotView | null = null;
        const fail = (error: Error) => {
            if (!live) return;
            console.error('[mascot] could not be drawn', error);
            setState('failed');
        };
        setState('loading');
        importWithChunkRecovery(load).then(({ createMascotView }) => {
            if (!live) return;
            opened = createMascotView(canvas, {
                moves: () => !motion.matches,
                mouth: player.mouth,
                onStatus: (status) => {
                    if (!live || status.state === 'empty') return;
                    if (status.state === 'failed') fail(status.error);
                    else setState(status.state);
                    if (status.state === 'shown') onArrive(status.id);
                },
            });
            setView(opened);
        }).catch(fail);
        return () => {
            live = false;
            opened?.dispose();
            setView(null);
            onArrive(null);
        };
    }, [canvasRef, player, onArrive, load, wanted, attempt]);

    const drawnRef = React.useRef(OFF);
    React.useLayoutEffect(() => view?.act(act), [view, act]);
    React.useLayoutEffect(() => {
        if (!view) return;
        const draw = (next: MascotLayout) => {
            drawnRef.current = next;
            view.setLayout(next);
        };
        const from = drawnRef.current;
        const to = layout ?? OFF;
        if (prefersReducedMotion() || !glides(from, to)) {
            draw(to);
            return;
        }
        const startedAt = performance.now();
        return onEachFrame(() => {
            const part = Math.min(1, (performance.now() - startedAt) / GLIDE_MS);
            draw(between(from, to, part));
            return part < 1;
        });
    }, [view, layout]);
    React.useEffect(() => view?.cover(paused), [view, paused]);
    React.useEffect(() => view?.mood(mood), [view, mood]);
    React.useEffect(() => view?.want(mascot), [view, mascot]);
    React.useEffect(() => view ? registerMascotPrepare((id) => view.prepare(id)) : undefined, [view]);

    const looking = view !== null && layout !== null && !paused;
    React.useEffect(() => {
        if (!view || !looking) return;
        const follow = (event: PointerEvent) => view.look(
            (event.clientX / window.innerWidth) * 2 - 1,
            (event.clientY / window.innerHeight) * 2 - 1,
        );
        window.addEventListener('pointermove', follow, { passive: true });
        return () => window.removeEventListener('pointermove', follow);
    }, [view, looking]);

    const retry = React.useCallback(() => setAttempt((count) => count + 1), []);
    return { state, retry };
};