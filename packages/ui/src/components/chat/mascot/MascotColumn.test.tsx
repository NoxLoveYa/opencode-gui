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
    const board = () => host.querySelector<HTMLElement>('[data-stage-board]:not([hidden])');
    const title = () => board()?.querySelector('h2')?.textContent;
    const press = async (label: string) => { await act(async () => board()?.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click()); };
    // The cards of the board the reader can act on: a covered front is inert, a kept card is hidden.
    const answerable = () => [...host.querySelectorAll('[data-secret-request-status="waiting"]')].filter((card) => !card.closest('[inert], [hidden]')).length;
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

test('on Stage what is being typed into a secret card survives a new request, another session and a closed board', async () => {
    const dom = installDom((input) => (
        new URL(input instanceof Request ? input.url : String(input), 'http://localhost').pathname === '/api/openchamber/secret/connection'
            ? Promise.resolve(Response.json({ canSendValues: true }))
            : new Promise<Response>(() => {})
    ));
    const { ParityProviders } = await import('@/components/chat/engine/native/testing/ParityProviders');
    const { MascotColumn } = await import('./MascotColumn');
    const { dict } = await import('@/lib/i18n/messages/en');
    const { useUIStore } = await import('@/stores/useUIStore');
    const { applyWaitingPageEvent, resetGlobalBlockingRequests } = await import('@/sync/global-blocking-requests');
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
    let transcriptAsked = 0;
    const showTranscript = () => { transcriptAsked += 1; };
    const ref = { current: null };
    const asked = (callID: string, label: string): LatestReplyRecord['parts'][number] => ({
        id: callID, sessionID, messageID: 'msg_2', type: 'tool', callID, tool: 'openchamber_secret',
        state: { status: 'running', input: { action: 'secret.request', parameters: { label, reason: 'To deploy' } }, time: { start: 3 } },
    });
    const turnOf = (...parts: LatestReplyRecord['parts']): LatestReplyRecord[] => [
        { info: { id: 'msg_1', sessionID, role: 'user', time: { created: 1 } }, parts: [] },
        { info: { id: 'msg_2', sessionID, role: 'assistant', agent: 'build', providerID: 'anthropic', modelID: 'opus', time: { created: 2 } }, parts },
    ];
    const one = turnOf(asked('call_1', 'Deploy key'));
    const two = turnOf(asked('call_1', 'Deploy key'), asked('call_2', 'Signing key'));
    interface Shown { records: LatestReplyRecord[]; session: string; draft: boolean; permission: boolean }
    let shown: Shown = {
        records: one, session: sessionID, draft: false, permission: false,
    };
    const show = async (change: Partial<Shown> = {}) => {
        shown = { ...shown, ...change };
        await act(async () => root.render(
            <ParityProviders sessionId={sessionID} directory={directory}>
                <div>
                    <MascotColumn
                        visible sessionId={shown.session} directory={directory} ready records={shown.records} streamingMessageId={null}
                        status={{ type: 'busy' }} working draft={shown.draft} expanded={false} onScreen forms={[]}
                        permissions={shown.permission ? [{ id: 'per_1', sessionID, action: 'shell', resources: ['ls'] }] : []}
                        transcript={{ open: false, show: showTranscript }} onStage={ignore}
                        gestures={{ rootRef: ref, scrollRef: ref, active: false, open: false, show: ignore, hide: ignore, previousTurn: ignore }}
                    />
                </div>
            </ParityProviders>,
        ));
        await settle();
    };
    const waiting = async (type: 'openchamber.page-waiting' | 'openchamber.page-settled', callID: string) => {
        await act(async () => applyWaitingPageEvent(
            type === 'openchamber.page-waiting'
                ? { type, properties: { sessionID, directory, page: { id: callID, title: callID } } }
                : { type, properties: { sessionID, pageID: callID } },
            () => directory,
        ));
        await settle();
    };
    const fields = () => [...host.querySelectorAll<HTMLInputElement>(`input[aria-label="${dict['chat.secretRequest.inputLabel']}"]`)];
    const onScreen = () => fields().filter((field) => !field.closest('[hidden]'));
    const board = () => host.querySelector<HTMLElement>('[data-stage-board]');
    const press = async (label: string) => { await act(async () => board()?.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.click()); await settle(); };
    try {
        useUIStore.setState({ isMobile: false, chatPresence: 'stage', defaultMascot: 'claude' });
        await waiting('openchamber.page-waiting', 'call_1');
        await show();
        const typing = onScreen()[0];
        await act(async () => {
            typing.focus();
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(typing, 'fixture-not-a-secret');
            typing.dispatchEvent(new Event('input', { bubbles: true }));
            // React, loaded before this document existed, reads a field's value on a key release.
            typing.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
        });
        const kept = () => {
            expect(fields()).toContain(typing);
            expect(typing.value).toBe('fixture-not-a-secret');
        };

        // A permission and a second secret arrive while the first is being typed.
        await show({ records: two, permission: true });
        await waiting('openchamber.page-waiting', 'call_2');
        kept();
        expect(onScreen()).toEqual([typing]);
        // The new one is announced beside the card in use.
        expect(host.querySelector('[data-stage-waiting]')?.getAttribute('data-stage-waiting')).toBe('2');

        await show({ session: 'ses_other', records: [], permission: false });
        kept();
        expect(onScreen()).toEqual([]);
        await show({ session: sessionID, records: two });
        await press(dict['mascot.board.previous']);
        kept();
        expect(onScreen()).toEqual([typing]);

        await press(dict['mascot.board.close']);
        kept();
        await show({ draft: true });
        kept();
        await show({ draft: false });
        await act(async () => host.querySelector<HTMLElement>('[data-stage-reopen]')?.click());
        await settle();
        kept();
        expect(onScreen()).toEqual([typing]);

        // Once it is answered the next one waiting is shown, and the draft is gone with its card.
        await waiting('openchamber.page-settled', 'call_1');
        await show({ records: turnOf(asked('call_2', 'Signing key')) });
        expect(fields()).not.toContain(typing);
        expect(onScreen().length).toBe(1);
        expect(onScreen()[0].value).toBe('');

        // A request can be listed before its card has reached the chat. Picked then, the board takes it when it does.
        await waiting('openchamber.page-waiting', 'call_3');
        await act(async () => host.querySelector<HTMLElement>('[data-stage-waiting]')?.click());
        await settle();
        await act(async () => document.querySelector<HTMLElement>('[data-stage-waiting-item="call_3"]')?.click());
        await settle();
        await show({ records: turnOf(asked('call_2', 'Signing key'), asked('call_3', 'Release key')) });
        expect(onScreen()[0].closest('[data-secret-request-status]')?.textContent).toContain('Release key');
        expect(transcriptAsked).toBe(0);
    } finally {
        await act(async () => root.unmount());
        resetGlobalBlockingRequests();
        restoreLayout();
        useUIStore.setState(uiBefore);
        await dom.restore();
    }
});