import React from 'react';
import { create } from 'zustand';

import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { subscribePageWaits } from '@/sync/global-blocking-requests';

export type SecretKeep = 'once' | 'chat' | 'project' | 'global';

/** The answer under way. The object is its own token: only its maker may act on what it took. */
interface Claim {
    action: string;
}

interface SecretDraft {
    sessionId: string;
    callId: string;
    values: Readonly<Record<string, string>>;
    keep: Readonly<Record<string, SecretKeep>>;
    claim: Claim | null;
    /** The call takes no more answers, until it is announced as waiting again. */
    settled: boolean;
}

export const useSecretDraftStore = create<{ drafts: ReadonlyMap<string, SecretDraft> }>(() => ({ drafts: new Map() }));

const keyOf = (sessionId: string, callId: string) => JSON.stringify([getRuntimeKey(), sessionId, callId]);

const held = (key: string): SecretDraft | undefined => useSecretDraftStore.getState().drafts.get(key);

const write = (key: string, next: SecretDraft | null): void => {
    const drafts = new Map(useSecretDraftStore.getState().drafts);
    if (next) drafts.set(key, next);
    else if (!drafts.delete(key)) return;
    useSecretDraftStore.setState({ drafts });
};

const EMPTY = { values: {}, keep: {}, claim: null, settled: false } satisfies Partial<SecretDraft>;

const untyped = (draft: SecretDraft): SecretDraft => ({ ...draft, values: EMPTY.values, keep: EMPTY.keep });

export const dropSecretDrafts = (sessionId: string): void => {
    const { drafts } = useSecretDraftStore.getState();
    const kept = new Map([...drafts].filter(([, draft]) => draft.sessionId !== sessionId));
    if (kept.size !== drafts.size) useSecretDraftStore.setState({ drafts: kept });
};

subscribePageWaits((waits) => {
    for (const { sessionId, callId, state } of waits) {
        const key = keyOf(sessionId, callId);
        const draft = held(key);
        if (state === 'settled') write(key, { ...untyped(draft ?? { sessionId, callId, ...EMPTY }), settled: true });
        else if (state === 'ended') {
            if (draft) write(key, untyped(draft));
        } else if (draft?.settled) write(key, null);
    }
});

subscribeRuntimeEndpointChanged(({ runtimeKey, previousRuntimeKey }) => {
    if (runtimeKey !== previousRuntimeKey) useSecretDraftStore.setState({ drafts: new Map() });
});

export const useSecretDraft = (sessionId: string, callId: string, ended = false) => {
    const key = keyOf(sessionId, callId);
    const draft = useSecretDraftStore((state) => state.drafts.get(key));
    const actions = React.useMemo(() => {
        const read = (): SecretDraft => held(key) ?? { sessionId, callId, ...EMPTY };
        return {
            setValue: (field: string, value: string) => write(key, { ...read(), values: { ...read().values, [field]: value } }),
            setKeep: (field: string, keep: SecretKeep) => write(key, { ...read(), keep: { ...read().keep, [field]: keep } }),
            claim: (action: string) => {
                if (read().claim) return null;
                const claim: Claim = { action };
                write(key, { ...read(), claim });
                // Nothing, once the server was left or the call was asked again.
                const own = () => {
                    const current = held(key);
                    return current?.claim === claim ? current : null;
                };
                return {
                    mayReport: () => own()?.settled === false,
                    answered: () => {
                        const current = own();
                        if (current) write(key, { ...untyped(current), claim: null, settled: true });
                    },
                    release: () => {
                        const current = own();
                        if (current) write(key, { ...current, claim: null });
                    },
                };
            },
            discard: (): void => {
                const current = held(key);
                if (current) write(key, untyped(current));
            },
        };
    }, [key, sessionId, callId]);
    const { discard } = actions;
    React.useEffect(() => {
        if (ended) discard();
    }, [ended, discard]);
    const values: Readonly<Record<string, string>> = draft?.values ?? EMPTY.values;
    const keep: Readonly<Record<string, SecretKeep>> = draft?.keep ?? EMPTY.keep;
    return { values, keep, action: draft?.claim?.action ?? null, settled: draft?.settled ?? false, ...actions };
};
