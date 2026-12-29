import { expect, test } from 'bun:test';
import type { MascotView } from '@openchamber/mascots';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';
import { createSpeechPlayer } from '@/lib/mascot/speechPlayer';
import type { MascotScene } from '@/lib/mascot/types';
import { laidOut } from './testing/laidOut';

const scene: MascotScene = { mood: 'idle', beats: [], board: [] };
const ignore = () => undefined;

test('she draws on one canvas, says so when 3D is refused, comes back on retry and is disposed of with the column', async () => {
    const dom = installDom(() => new Promise<Response>(() => {}));
    const { ParityProviders } = await import('@/components/chat/engine/native/testing/ParityProviders');
    const { Companion } = await import('./Companion');
    const restoreLayout = laidOut({ clientWidth: 1364, clientHeight: 1160 });
    const drawn: Array<{ canvas: HTMLCanvasElement; disposed: number }> = [];
    let refused = true;
    const load = async () => ({
        createMascotView: (canvas: HTMLCanvasElement): MascotView => {
            if (refused) throw new Error('WebGL is refused');
            const entry = { canvas, disposed: 0 };
            drawn.push(entry);
            return {
                want: ignore, prepare: ignore, setLayout: ignore, cover: ignore, mood: ignore, act: ignore, look: ignore,
                dispose: () => { entry.disposed += 1; },
            };
        },
    });
    const player = createSpeechPlayer({ frames: () => ignore, now: () => 0 });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const settle = async () => {
        for (let round = 0; round < 20; round += 1) await act(async () => { await Promise.resolve(); });
    };
    const show = async (draft: boolean) => {
        await act(async () => root.render(
            <ParityProviders sessionId="ses_1" directory="/repo">
                <Companion mascot="claude" scene={scene} player={player} draft={draft} expanded={false} onScreen load={load} />
            </ParityProviders>,
        ));
        await settle();
    };
    try {
        await show(false);
        const retry = host.querySelector<HTMLElement>('[data-mascot-status="failed"] button');
        expect(retry).not.toBeNull();

        refused = false;
        await act(async () => retry?.click());
        await settle();
        expect(host.querySelector('[data-mascot-status="failed"]')).toBeNull();

        await show(true);
        expect(drawn.map(({ canvas, disposed }) => [canvas === host.querySelector('canvas'), disposed])).toEqual([[true, 0]]);

        await act(async () => root.render(null));
        expect(drawn.map(({ disposed }) => disposed)).toEqual([1]);
    } finally {
        await act(async () => root.unmount());
        restoreLayout();
        await dom.restore();
    }
});
