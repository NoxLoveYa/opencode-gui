import { afterAll, expect, spyOn, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { OpenCode } from '@opencode/client';

import { installDom } from '@/components/chat/engine/native/testing/dom';

const dom = installDom(() => new Promise<Response>(() => {}));
const { I18nProvider } = await import('@/lib/i18n');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { SyncProvider } = await import('@/sync/sync-context');
const { getSyncChildStores } = await import('@/sync/sync-refs');
const { revealRequest } = await import('@/sync/request-reveal');
const sessionActions = await import('@/sync/session-actions');
const { ChatColumnSessionContext } = await import('../chatColumnSession');
const { SessionDocks } = await import('./SessionDocks');
const { showStageDock, StageDocksContext } = await import('./stageDock');

const sdk = OpenCode.make({ baseUrl: 'http://docks.test', fetch: () => new Promise<Response>(() => undefined) });

afterAll(() => dom.restore());

test('on Stage the two docks take turns, keep what was typed and only the one shown answers the keyboard', async () => {
    const reply = spyOn(sessionActions, 'respondToPermission').mockResolvedValue(undefined);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    useSessionUIStore.setState({ currentSessionId: 'a' });
    await act(async () => root.render(
        <SyncProvider sdk={sdk} directory="/repo"><I18nProvider>
            <ChatColumnSessionContext.Provider value={{ sessionId: 'a', directory: '/repo' }}>
                <StageDocksContext.Provider value><SessionDocks directory="/repo" hidden={false} /></StageDocksContext.Provider>
            </ChatColumnSessionContext.Provider>
        </I18nProvider></SyncProvider>,
    ));
    await act(async () => {
        getSyncChildStores().getChild('/repo')?.setState({
            permission: { a: [{ id: 'per_a', sessionID: 'a', action: 'webfetch', resources: ['https://example.com/'] }] },
            form: { a: [{ id: 'form_a', sessionID: 'a', title: 'Which port', fields: [{ key: 'port', type: 'string', title: 'Port' }] }] },
        });
    });
    const dock = (title: string) => host.querySelector<HTMLElement>(`[role="dialog"][aria-label="${title}"]`);
    const onScreen = () => [dock('Permission required'), dock('Which port')].map((panel) => panel !== null && !panel.closest('[hidden]'));
    // Each lets the dock's listeners be set up again.
    const reject = () => act(async () => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', altKey: true, bubbles: true }));
    });
    try {
        expect(onScreen()).toEqual([true, false]);
        await act(async () => host.querySelector<HTMLElement>('[role="dialog"] button[title="Add a note"]')?.click());
        const note = host.querySelector<HTMLInputElement>('[data-permission-deny-reason]')!;
        await act(async () => {
            note.focus();
            Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(note, 'not this one');
            note.dispatchEvent(new Event('input', { bubbles: true }));
            // React, loaded before this document existed, reads a field's value on a key release.
            note.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
        });

        await act(async () => showStageDock('form_a'));
        expect(onScreen()).toEqual([false, true]);
        await reject();
        expect(reply).not.toHaveBeenCalled();

        await act(async () => showStageDock('per_a'));
        expect(onScreen()).toEqual([true, false]);
        expect(host.querySelector('[data-permission-deny-reason]')).toBe(note);
        expect(note.value).toBe('not this one');
        await reject();
        expect(reply).toHaveBeenCalledTimes(1);

        // Asked for from elsewhere, such as a notification.
        await act(async () => revealRequest('form_a'));
        expect(onScreen()).toEqual([false, true]);
    } finally {
        reply.mockRestore();
        await act(async () => root.unmount());
        host.remove();
    }
});
