import { expect, test } from 'bun:test';
import type { MascotView } from '@openchamber/mascots';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';
import { createSpeechPlayer } from '@/lib/mascot/speechPlayer';
import type { Turn } from '@/lib/mascot/turn';
import type { ChatPresence, MascotScene } from '@/lib/mascot/types';
import { laidOut } from './testing/laidOut';

const scene: MascotScene = { mood: 'idle', beats: [], board: [] };
const turn: Turn = { key: 'msg_1', records: [] };
const ignore = () => undefined;

test('she draws on one canvas in every view, says so when 3D is refused, comes back on retry and is disposed of with the column', async () => {
    const dom = installDom(() => new Promise<Response>(() => {}));
    const { ParityProviders } = await import('@/components/chat/engine/native/testing/ParityProviders');
    const { MascotLayer } = await import('./MascotLayer');
    const restoreLayout = laidOut({ clientWidth: 1364, clientHeight: 1160 });
    const drawn: Array<{ canvas: HTMLCanvasElement; disposed: number }> = [];
    let covered = false;
    let refused = true;
    const load = async () => ({
        createMascotView: (canvas: HTMLCanvasElement): MascotView => {
            if (refused) throw new Error('WebGL is refused');
            const entry = { canvas, disposed: 0 };
            drawn.push(entry);
            return {
                want: ignore, prepare: ignore, setLayout: ignore, mood: ignore, act: ignore, look: ignore,
                cover: (on: boolean) => { covered = on; },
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
    const show = async (draft: boolean, presence: ChatPresence = 'companion') => {
        await act(async () => root.render(
            <ParityProviders sessionId="ses_1" directory="/repo">
                <MascotLayer
                    presence={presence} mascot="claude" scene={scene} turn={turn} player={player} working={false} sessionId="ses_1"
                    directory="/repo" draft={draft} expanded={false} onScreen transcript={{ open: false, show: ignore }} onStage={ignore} load={load}
                />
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
        await show(false, 'stage');
        expect(host.querySelector('[data-mascot-layer="stage"]')).not.toBeNull();
        await show(false);
        expect(drawn.map(({ canvas, disposed }) => [canvas === host.querySelector('canvas'), disposed])).toEqual([[true, 0]]);

        const windowShown = async (detail: boolean) => act(async () => {
            window.dispatchEvent(new CustomEvent('openchamber:window-visibility', { detail }));
        });
        await windowShown(false);
        expect(covered).toBe(true);
        await windowShown(true);
        expect(covered).toBe(false);

        await act(async () => root.render(null));
        expect(drawn.map(({ disposed }) => disposed)).toEqual([1]);
    } finally {
        await act(async () => root.unmount());
        restoreLayout();
        await dom.restore();
    }
});
