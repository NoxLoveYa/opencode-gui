import { expect, test } from 'bun:test';
import type { MascotAct, MascotLayout, MascotView } from '@openchamber/mascots';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';
import { createSpeechPlayer } from '@/lib/mascot/speechPlayer';

const ignore = () => undefined;
const companion: MascotLayout = { kind: 'companion', width: 800, height: 600, scale: 300, x: 400, crown: 50 };

test('the view hears the act before the layout of the same commit, and an act alone sends no layout', async () => {
    const dom = installDom(() => new Promise<Response>(() => {}));
    const { useMascotView } = await import('./useMascotView');
    const told: string[] = [];
    const load = async () => ({
        createMascotView: (): MascotView => ({
            setLayout: (layout) => { told.push(`layout ${layout.kind}`); },
            act: (name) => { told.push(`act ${name}`); },
            want: ignore, prepare: ignore, cover: ignore, mood: ignore, look: ignore, dispose: ignore,
        }),
    });
    const player = createSpeechPlayer({ frames: () => ignore, now: () => 0 });
    const Column: React.FC<{ layout: MascotLayout | null; pose: MascotAct }> = ({ layout, pose }) => {
        const canvasRef = React.useRef<HTMLCanvasElement>(null);
        useMascotView(canvasRef, { mascot: 'claude', layout, paused: false, mood: 'idle', act: pose, player, onArrive: ignore, load });
        return <canvas ref={canvasRef} />;
    };
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const show = async (layout: MascotLayout | null, pose: MascotAct) => {
        told.length = 0;
        await act(async () => root.render(<Column layout={layout} pose={pose} />));
        for (let round = 0; round < 20; round += 1) await act(async () => { await Promise.resolve(); });
        return [...told];
    };
    try {
        expect(await show(companion, 'wait')).toEqual(['act wait', 'layout companion']);
        expect(await show(null, 'wait')).toEqual(['layout off']);
        expect(await show(companion, 'think')).toEqual(['act think', 'layout companion']);
        expect(await show(companion, 'talk')).toEqual(['act talk']);
    } finally {
        await act(async () => root.unmount());
        await dom.restore();
    }
});
