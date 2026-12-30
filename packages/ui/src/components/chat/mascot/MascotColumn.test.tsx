import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import { laidOut } from './testing/laidOut';

const directory = '/repo';
const sessionID = 'ses_mascot';

const withChat = async (run: (chat: { host: HTMLElement; show: (mode: 'classic' | 'companion' | 'stage') => Promise<void> }) => Promise<void>) => {
    const dom = installDom(() => new Promise<Response>(() => {}));
    const { ParityProviders } = await import('@/components/chat/engine/native/testing/ParityProviders');
    const { ChatContainer } = await import('../ChatContainer');
    const { useUIStore } = await import('@/stores/useUIStore');
    const { useSessionUIStore } = await import('@/sync/session-ui-store');
    const { useProjectsStore } = await import('@/stores/useProjectsStore');
    const { getSyncChildStores } = await import('@/sync/sync-refs');
    const uiBefore = useUIStore.getState();
    const sessionBefore = useSessionUIStore.getState();
    const projectsBefore = useProjectsStore.getState();
    const restoreLayout = laidOut({ clientWidth: 1364, clientHeight: 1160 });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const settle = async () => {
        for (let round = 0; round < 40; round += 1) await act(async () => { await Promise.resolve(); });
    };
    try {
        useUIStore.setState({ isMobile: false, chatPresence: 'classic', defaultMascot: 'claude' });
        useProjectsStore.setState({ projects: [{ id: 'repo', path: directory }] });
        useSessionUIStore.setState({ currentSessionId: sessionID, currentSessionDirectory: directory });
        await act(async () => root.render(
            <ParityProviders sessionId={sessionID} directory={directory}>
                <ChatContainer readOnly active autoOpenDraft={false} />
            </ParityProviders>,
        ));
        await act(async () => getSyncChildStores().ensureChild(directory, { bootstrap: false }).setState({
            message: { [sessionID]: [{ id: 'msg_1', sessionID, role: 'user', time: { created: 1 } }] },
            part: { msg_1: [{ id: 'prt_1', sessionID, messageID: 'msg_1', type: 'text', text: 'What is next?' }] },
        }));
        await settle();
        await run({
            host,
            show: async (chatPresence) => {
                await act(async () => useUIStore.setState({ chatPresence }));
                // A character view arrives behind its own import.
                if (chatPresence !== 'classic') await act(async () => { await import('./MascotColumn'); });
                await settle();
            },
        });
    } finally {
        await act(async () => root.unmount());
        restoreLayout();
        useUIStore.setState(uiBefore);
        useSessionUIStore.setState(sessionBefore);
        useProjectsStore.setState(projectsBefore);
        await dom.restore();
    }
};

test('switching to Companion and back keeps the transcript and the composer and leaves nothing behind', () => withChat(async ({ host, show }) => {
    const parts = () => ['[data-scrollbar="chat"]', '[data-composer-slot]'].map((part) => host.querySelector(part));
    const before = parts();
    expect(before).not.toContain(null);
    expect(host.querySelector('[data-mascot-layer]')).toBeNull();

    await show('companion');
    const column = host.querySelector<HTMLElement>('[data-mascot-room]');
    expect(column?.dataset.mascotRoom).toBe('stand');
    expect(host.querySelectorAll('canvas[data-mascot-canvas]').length).toBe(1);
    parts().forEach((part, at) => expect(part === before[at]).toBe(true));

    await show('classic');
    expect(host.querySelector('[data-mascot-layer]')).toBeNull();
    expect(column?.dataset.mascotRoom).toBeUndefined();
    expect(column?.style.getPropertyValue('--chat-side-room')).toBe('');
    parts().forEach((part, at) => expect(part === before[at]).toBe(true));
}));

test('on Stage the same transcript waits out of reach, and opens and closes without being built again', () => withChat(async ({ host, show }) => {
    const parts = () => ['[data-scrollbar="chat"]', '[data-composer-slot]'].map((part) => host.querySelector(part));
    const before = parts();
    const cover = () => host.querySelector<HTMLElement>('[data-transcript-cover]');
    const state = () => [cover()?.dataset.transcriptCover, cover()?.inert ?? false];
    const canvas = () => host.querySelector('canvas[data-mascot-canvas]');
    const press = async (run: () => void) => { await act(async () => run()); };

    await show('companion');
    const drawn = canvas();
    await show('stage');
    expect(canvas() === drawn).toBe(true);
    expect(state()).toEqual(['closed', true]);

    await press(() => host.querySelector<HTMLElement>('[data-stage-transcript]')?.click());
    expect(state()).toEqual(['open', false]);
    await press(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(state()).toEqual(['closed', true]);

    await press(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true })));
    expect(state()).toEqual(['open', false]);
    await press(() => host.querySelector<HTMLElement>('[data-transcript-close]')?.click());

    const { requestMessageFocus } = await import('@/lib/router/messageFocus');
    await press(() => requestMessageFocus(sessionID, 'msg_1'));
    expect(state()).toEqual(['open', false]);

    await show('classic');
    expect(state()).toEqual(['', false]);
    parts().forEach((part, at) => expect(part === before[at]).toBe(true));
}));

test('on Stage a secret request opens the closed board at once, is answered in one place, and can be asked for again', async () => {
    const dom = installDom(() => new Promise<Response>(() => {}));
    const { ParityProviders } = await import('@/components/chat/engine/native/testing/ParityProviders');
    const { MascotColumn } = await import('./MascotColumn');
    const { dict } = await import('@/lib/i18n/messages/en');
    const { useUIStore } = await import('@/stores/useUIStore');
    const { applyWaitingPageEvent, resetGlobalBlockingRequests } = await import('@/sync/global-blocking-requests');
    const { revealWaitingPage } = await import('@/sync/request-reveal');
    const uiBefore = useUIStore.getState();
    const restoreLayout = laidOut({ clientWidth: 1364, clientHeight: 1160 });
    const host = document.createElement('div');
    host.className = 'oc-chat-frame';
    document.body.append(host);
    const root = createRoot(host);
    const settle = async () => {
        for (let round = 0; round < 20; round += 1) await act(async () => { await Promise.resolve(); });
    };
    const ignore = () => undefined;
    const ref = { current: null };
    const records: LatestReplyRecord[] = [
        { info: { id: 'msg_1', sessionID, role: 'user', time: { created: 1 } }, parts: [] },
        {
            info: { id: 'msg_2', sessionID, role: 'assistant', agent: 'build', providerID: 'anthropic', modelID: 'opus', time: { created: 2 } },
            parts: [
                {
                    id: 'call_0', sessionID, messageID: 'msg_2', type: 'tool', callID: 'call_0', tool: 'openchamber_render',
                    state: { status: 'completed', input: { title: 'Chart', html: '<p>Chart</p>' }, output: '', metadata: { openchamber: { ok: true } }, time: { start: 2, end: 3 } },
                },
                {
                    id: 'call_1', sessionID, messageID: 'msg_2', type: 'tool', callID: 'call_1', tool: 'openchamber_secret',
                    state: { status: 'running', input: { action: 'secret.request', parameters: { label: 'Deploy key', reason: 'To deploy' } }, time: { start: 3 } },
                },
            ],
        },
    ];
    const show = async (transcriptOpen: boolean) => {
        await act(async () => root.render(
            <ParityProviders sessionId={sessionID} directory={directory}>
                <div>
                    <MascotColumn
                        visible sessionId={sessionID} directory={directory} ready records={records} streamingMessageId={null}
                        status={{ type: 'busy' }} working permissions={[]} forms={[]} draft={false} expanded={false} onScreen
                        transcript={{ open: transcriptOpen, show: ignore }} onStage={ignore}
                        gestures={{ rootRef: ref, scrollRef: ref, active: false, open: transcriptOpen, show: ignore, hide: ignore, previousTurn: ignore }}
                    />
                </div>
            </ParityProviders>,
        ));
        await settle();
    };
    const board = () => host.querySelector<HTMLElement>('[data-stage-board]');
    const title = () => board()?.querySelector('h2')?.textContent;
    const press = async (label: string) => { await act(async () => board()?.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click()); };
    // The cards of the board the reader can act on: a covered front is inert.
    const answerable = () => [...host.querySelectorAll('[data-secret-request-status="waiting"]')].filter((card) => !card.closest('[inert]')).length;
    try {
        useUIStore.setState({ isMobile: false, chatPresence: 'stage', defaultMascot: 'claude' });
        await show(false);
        // The reader looks at the earlier page, then closes the board.
        await press(dict['mascot.board.next']);
        await press(dict['mascot.board.previous']);
        expect(title()).toBe('Chart');
        await press(dict['mascot.board.close']);
        expect(board()).toBeNull();

        await act(async () => applyWaitingPageEvent(
            { type: 'openchamber.page-waiting', properties: { sessionID, directory, page: { id: 'call_1', title: 'Deploy key' } } },
            () => directory,
        ));
        await settle();
        expect(answerable()).toBe(1);

        await press(dict['mascot.board.close']);
        expect(board()).toBeNull();
        await act(async () => revealWaitingPage(sessionID));
        await settle();
        expect(answerable()).toBe(1);

        // With the transcript open, its own card is the one place to answer.
        await show(true);
        expect(answerable()).toBe(0);
    } finally {
        await act(async () => root.unmount());
        resetGlobalBlockingRequests();
        restoreLayout();
        useUIStore.setState(uiBefore);
        await dom.restore();
    }
});
