// What is typed into a waiting secret card, and the answer it is sending, shared by every copy of the card
// in this window. Memory only: a draft may hold a secret, so nothing here is persisted, synced or logged.
import React from 'react';
import { create } from 'zustand';

import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { subscribeSettledPages } from '@/sync/global-blocking-requests';

export type SecretKeep = 'once' | 'chat' | 'project' | 'global';

export interface SecretDraft {
    sessionId: string;
    callId: string;
    values: Readonly<Record<string, string>>;
    keep: Readonly<Record<string, SecretKeep>>;
    // The one answer in flight for this request, or null.
    action: string | null;
}

export const useSecretDraftStore = create<{ drafts: ReadonlyMap<string, SecretDraft> }>(() => ({ drafts: new Map() }));

const keyOf = (sessionId: string, callId: string) => JSON.stringify([getRuntimeKey(), sessionId, callId]);

const write = (key: string, next: SecretDraft | null): void => {
    const drafts = new Map(useSecretDraftStore.getState().drafts);
    if (next) drafts.set(key, next);
    else if (!drafts.delete(key)) return;
    useSecretDraftStore.setState({ drafts });
};

const dropWhere = (matches: (draft: SecretDraft) => boolean): void => {
    const { drafts } = useSecretDraftStore.getState();
    const kept = new Map([...drafts].filter(([, draft]) => !matches(draft)));
    if (kept.size !== drafts.size) useSecretDraftStore.setState({ drafts: kept });
};

export const dropSecretDrafts = (sessionId: string): void => dropWhere((draft) => draft.sessionId === sessionId);

subscribeSettledPages((settled) => {
    const keys = new Set(settled);
    dropWhere((draft) => keys.has(`${draft.sessionId}:${draft.callId}`));
});

subscribeRuntimeEndpointChanged(({ runtimeKey, previousRuntimeKey }) => {
    if (runtimeKey !== previousRuntimeKey) dropWhere(() => true);
});

const EMPTY = { values: {}, keep: {}, action: null } satisfies Partial<SecretDraft>;

export const useSecretDraft = (sessionId: string, callId: string) => {
    const key = keyOf(sessionId, callId);
    const draft = useSecretDraftStore((state) => state.drafts.get(key));
    const actions = React.useMemo(() => {
        const read = (): SecretDraft => useSecretDraftStore.getState().drafts.get(key) ?? { sessionId, callId, ...EMPTY };
        return {
            setValue: (field: string, value: string) => write(key, { ...read(), values: { ...read().values, [field]: value } }),
            setKeep: (field: string, keep: SecretKeep) => write(key, { ...read(), keep: { ...read().keep, [field]: keep } }),
            // False while another answer for this request is in flight, from this copy or another.
            claim: (action: string): boolean => {
                if (read().action !== null) return false;
                write(key, { ...read(), action });
                return true;
            },
            release: (): void => {
                const held = useSecretDraftStore.getState().drafts.get(key);
                if (held) write(key, { ...held, action: null });
            },
            clear: (): void => write(key, null),
        };
    }, [key, sessionId, callId]);
    const values: Readonly<Record<string, string>> = draft?.values ?? EMPTY.values;
    const keep: Readonly<Record<string, SecretKeep>> = draft?.keep ?? EMPTY.keep;
    return { values, keep, action: draft?.action ?? null, ...actions };
};
