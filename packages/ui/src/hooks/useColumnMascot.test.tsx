import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { useColumnAutoReadAloud } from '@/components/chat/column/useColumnAutoReadAloud';
import { I18nProvider } from '@/lib/i18n';
import { useMascotVoiceOwner } from '@/lib/mascot/voiceOwner';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';
import type { Session } from '@/lib/opencode/model';
import { activeReadingKey, startReading, stopActiveReading } from '@/lib/voice/activeReading';
import { browserVoiceService } from '@/lib/voice/browserVoiceService';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type OpenCodeClient, type SyncRuntime } from '@/sync/sync-runtime-context';
import { useColumnMascot, useSpeechSnapshot } from './useColumnMascot';

type Grant<T> = (lock: Lock) => T | Promise<T>;

const user: LatestReplyRecord = { info: { id: 'msg_user', role: 'user', sessionID: 'ses_1', time: { created: 1 } }, parts: [] };
const reply: LatestReplyRecord = {
    info: {
        id: 'msg_reply', role: 'assistant', sessionID: 'ses_1', agent: 'build', providerID: 'anthropic', modelID: 'opus',
        time: { created: 2, completed: 3 }, finish: 'stop',
    },
    parts: [{ id: 'msg_reply:text:0', sessionID: 'ses_1', messageID: 'msg_reply', type: 'text', text: 'All done.' }],
};
const NONE: never[] = [];
const NO_OLDER = new Set<string>();

let caption: string | undefined;

const Column: React.FC<{ records: LatestReplyRecord[]; working: boolean }> = ({ records, working }) => {
    const { player } = useColumnMascot({
        visible: true, sessionId: 'ses_1', directory: '/repo', ready: true, records,
        streamingMessageId: null, status: { type: working ? 'busy' : 'idle' }, working, permissions: NONE, forms: NONE,
    });
    caption = useSpeechSnapshot(player).beat?.text;
    useColumnAutoReadAloud({
        pinned: false, currentSessionKey: 'ses_1', currentSessionId: 'ses_1', ready: true, sessionIsWorking: working,
        sessionStatusType: working ? 'busy' : 'idle', sessionMessages: records, olderCompletedReplyIds: NO_OLDER,
    });
    return null;
};

const createRuntime = (): SyncRuntime => {
    const childStores = new ChildStoreManager();
    // SAFETY: the hooks under test read the child stores only; the SDK is never called.
    const sdk = {} as OpenCodeClient;
    return {
        runtimeKey: 'mascot-test',
        sdk,
        childStores,
        messageLoader: new SessionMessageLoader(childStores, {
            sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
            runtimeKey: 'mascot-test',
        }),
        currentDirectory: { get: () => '/repo', subscribe: () => () => undefined },
    };
};

const initialUi = useUIStore.getState();
const initialConfig = useConfigStore.getState();
const originals = new Map<string, PropertyDescriptor | undefined>();
const readers: string[] = [];
let root: Root;
let runtime: SyncRuntime;
let spies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
    readers.length = 0;
    const dom = new Window({ url: 'http://localhost' });
    // The one window of these tests always gets the voice seat.
    Object.defineProperty(dom.navigator, 'locks', { configurable: true, value: {
        // Auto read-aloud claims its reply through the same locks, without options.
        request: async <T,>(name: string, first: LockOptions | Grant<T>, second?: Grant<T>): Promise<T | undefined> => {
            const grant = first instanceof Function ? first : second;
            return grant?.({ name, mode: 'exclusive' });
        },
    } });
    const globals = {
        window: dom,
        document: dom.document,
        navigator: dom.navigator,
        requestAnimationFrame: () => 0,
        cancelAnimationFrame: () => undefined,
        CustomEvent: dom.CustomEvent,
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(globals)) {
        originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    spies = [
        spyOn(browserVoiceService, 'waitForVoices').mockImplementation(async () => []),
        spyOn(browserVoiceService, 'resumeAudioContext').mockImplementation(async () => undefined),
        spyOn(browserVoiceService, 'cancelSpeech').mockImplementation(() => undefined),
        // As the real service does: it asks once more before the first sound.
        spyOn(browserVoiceService, 'speakText').mockImplementation(async (_text, _language, _onEnd, options) => {
            await options?.beforePlayback?.({ pause: () => undefined, resume: () => undefined });
            readers.push(activeReadingKey() ?? '');
        }),
    ];
    useConfigStore.setState({ voiceProvider: 'browser', autoReadAloudEnabled: true, currentProviderId: 'anthropic', currentModelId: 'opus' });
    runtime = createRuntime();
    root = createRoot(document.createElement('div'));
});

afterEach(async () => {
    await act(async () => root.unmount());
    stopActiveReading();
    for (const spy of spies) spy.mockRestore();
    useUIStore.setState(initialUi);
    useConfigStore.setState(initialConfig);
    for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
    }
});

const show = (records: LatestReplyRecord[], working: boolean) => act(async () => root.render(
    <SyncRuntimeContext.Provider value={runtime}>
        <I18nProvider><Column records={records} working={working} /></I18nProvider>
    </SyncRuntimeContext.Provider>,
));

const finishOneReply = async () => {
    await show([user], true);
    await show([user, reply], false);
};

describe('her voice and auto read-aloud', () => {
    test('reads a finished reply once, in her voice', async () => {
        useUIStore.setState({ chatPresence: 'companion', mascotVoice: true });
        await finishOneReply();
        expect(caption).toBe('All done.');
        expect(readers).toHaveLength(1);
        expect(readers[0].startsWith('mascot:')).toBe(true);
    });

    test('leaves the reply to auto read-aloud in a subagent, where she has no voice', async () => {
        useUIStore.setState({ chatPresence: 'stage', mascotVoice: true });
        // SAFETY: the hook reads only whether the stored session has a parent.
        runtime.childStores.ensureChild('/repo', { bootstrap: false }).setState({
            session: [{ id: 'ses_1', parentID: 'ses_0', title: 'Child', directory: '/repo', time: { created: 1, updated: 1 } } as Session],
        });
        await finishOneReply();
        expect(readers).toEqual(['msg_reply']);
    });

    test('leaves the reply to auto read-aloud until the page may play audio', async () => {
        Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { hasBeenActive: false } });
        useUIStore.setState({ chatPresence: 'companion', mascotVoice: true });
        await finishOneReply();
        expect(readers).toEqual(['msg_reply']);
    });

    test('falls silent when the window is minimized, and keeps the reply to replay on return', async () => {
        useUIStore.setState({ chatPresence: 'companion', mascotVoice: true });
        await finishOneReply();
        expect(activeReadingKey()?.startsWith('mascot:')).toBe(true);

        await windowShown(false);
        expect(activeReadingKey()).toBeUndefined();
        expect(caption).toBeUndefined();
        expect(useMascotVoiceOwner.getState().readsSession).toBeNull();

        await windowShown(true);
        expect(caption).toBe('All done.');
        expect(readers).toHaveLength(1);
        expect(useMascotVoiceOwner.getState().readsSession).toBe('ses_1');
    });

    const windowShown = (detail: boolean) => act(async () => {
        window.dispatchEvent(new CustomEvent('openchamber:window-visibility', { detail }));
    });

    const characterViews = [['companion', true], ['companion', false], ['stage', true]] as const;
    for (const [chatPresence, mascotVoice] of characterViews) {
        test(`reads nothing on its own beside her in a hidden window (${chatPresence}, her voice ${mascotVoice})`, async () => {
            useUIStore.setState({ chatPresence, mascotVoice });
            await show([user], true);
            await windowShown(false);
            await show([user, reply], false);
            expect(readers).toEqual([]);

            // It was not queued for the return either.
            await windowShown(true);
            expect(readers.filter((reader) => reader === 'msg_reply')).toEqual([]);
        });
    }

    for (const chatPresence of ['companion', 'stage'] as const) {
        test(`stops an automatic reading that is running when the window hides beside her (${chatPresence})`, async () => {
            useUIStore.setState({ chatPresence, mascotVoice: false });
            await finishOneReply();
            expect(activeReadingKey()).toBe('msg_reply');
            await windowShown(false);
            expect(activeReadingKey()).toBeUndefined();
        });
    }

    test('leaves a reading the user started, and every reading in Classic, when the window hides', async () => {
        useUIStore.setState({ chatPresence: 'companion', mascotVoice: false });
        await finishOneReply();
        // The play button of the same message.
        await act(async () => {
            startReading('msg_reply', () => undefined);
        });
        await windowShown(false);
        expect(activeReadingKey()).toBe('msg_reply');

        await windowShown(true);
        await act(async () => stopActiveReading());
        await act(async () => useUIStore.setState({ chatPresence: 'classic' }));
        await show([user], true);
        const next = { ...reply, info: { ...reply.info, id: 'msg_next' } };
        await show([user, next], false);
        await windowShown(false);
        expect(activeReadingKey()).toBe('msg_next');
    });

    test('drops a reading still waiting to start when the window hides beside her', async () => {
        useUIStore.setState({ chatPresence: 'companion', mascotVoice: false });
        let voicesArrive: (voices: SpeechSynthesisVoice[]) => void = () => undefined;
        const voices = new Promise<SpeechSynthesisVoice[]>((resolve) => { voicesArrive = resolve; });
        spies.push(spyOn(browserVoiceService, 'waitForVoices').mockImplementation(() => voices));
        await finishOneReply();
        expect(readers).toEqual([]);
        await windowShown(false);
        await act(async () => voicesArrive([]));
        expect(readers).toEqual([]);
    });

    test('still reads in a hidden window in Classic, as it always did', async () => {
        useUIStore.setState({ chatPresence: 'classic', mascotVoice: true });
        await show([user], true);
        await windowShown(false);
        await show([user, reply], false);
        expect(readers).toEqual(['msg_reply']);
    });

    test('leaves auto read-aloud alone while her voice is off', async () => {
        useUIStore.setState({ chatPresence: 'companion', mascotVoice: false });
        await finishOneReply();
        expect(readers).toEqual(['msg_reply']);
    });
});
