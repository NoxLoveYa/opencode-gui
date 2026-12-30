import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';
import { createSpeechPlayer } from '@/lib/mascot/speechPlayer';
import type { MascotBeat } from '@/lib/mascot/types';

test('the caption reads exactly as the line was written, also in languages without spaces', async () => {
    const dom = installDom(() => new Promise<Response>(() => {}));
    const { ParityProviders } = await import('@/components/chat/engine/native/testing/ParityProviders');
    const { MascotCaption } = await import('./MascotCaption');
    const player = createSpeechPlayer({ frames: () => () => undefined, now: () => 0 });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
        for (const text of ['修正しました。テストも通ります。', '我们已经修好了。', 'It is fixed, and the tests pass.']) {
            const beat: MascotBeat = { id: text, messageId: 'msg_1', text, act: 'talk' };
            player.load([beat]);
            await act(async () => root.render(
                <ParityProviders sessionId="ses_1" directory="/repo">
                    <MascotCaption mascot="claude" beat={beat} speech={player.getSnapshot()} player={player} />
                </ParityProviders>,
            ));
            expect(host.querySelector('.mascot-caption__text')?.textContent).toBe(text);
            player.reset();
        }
    } finally {
        await act(async () => root.unmount());
        await dom.restore();
    }
});
