import { expect, spyOn, test } from 'bun:test';
import React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';

// Its own file: the slot keeps the view it has loaded, and this is about the time before that.
test('a saved Stage covers the transcript for its view, and gives it back when the view does not come', async () => {
    const dom = installDom(() => new Promise<Response>(() => {}));
    const { MascotSlot } = await import('./MascotSlot');
    const { useUIStore } = await import('@/stores/useUIStore');
    const uiBefore = useUIStore.getState();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onStage: boolean[] = [];
    const report = (on: boolean) => { onStage.push(on); };
    const ignore = () => undefined;
    const ref = { current: null };
    const delays = spyOn(globalThis, 'setTimeout');
    try {
        useUIStore.setState({ isMobile: false, chatPresence: 'stage' });
        // Synchronous, so the view cannot have arrived yet.
        act(() => root.render(
            <MascotSlot
                pinned={false} visible sessionId="ses_1" directory="/project" ready records={[]} streamingMessageId={null}
                status={{ type: 'idle' }} working={false} permissions={[]} forms={[]} draft={false} expanded={false} onScreen
                transcript={{ open: false, show: ignore }} onStage={report}
                gestures={{ rootRef: ref, scrollRef: ref, active: false, open: false, show: ignore, hide: ignore, previousTurn: ignore }}
            />,
        ));
        expect(onStage).toEqual([true]);

        // Still synchronous: the limit passes before the view can arrive.
        const limit = delays.mock.calls.find(([, ms]) => ms === 5000)?.[0];
        if (!(limit instanceof Function)) throw new Error('Nothing limits how long the transcript stays covered');
        act(() => { limit(); });
        expect(onStage).toEqual([true, false]);
    } finally {
        delays.mockRestore();
        act(() => root.unmount());
        useUIStore.setState(uiBefore);
        await dom.restore();
    }
});
