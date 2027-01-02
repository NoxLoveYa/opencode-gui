const reasons = new Map<string, string>();
const MAX_PERMISSION_DRAFTS = 50;

const draftKey = (runtimeKey: string, sessionID: string, requestID: string): string =>
  [runtimeKey, sessionID, requestID].join('\u0000');

export const loadPermissionDraft = (runtimeKey: string, sessionID: string, requestID: string): string =>
  reasons.get(draftKey(runtimeKey, sessionID, requestID)) ?? '';

export function savePermissionDraft(runtimeKey: string, sessionID: string, requestID: string, reason: string): void {
  const key = draftKey(runtimeKey, sessionID, requestID);
  reasons.delete(key);
  if (!reason) return;
  reasons.set(key, reason);
  if (reasons.size > MAX_PERMISSION_DRAFTS) {
    const oldest = reasons.keys().next().value;
    if (oldest !== undefined) reasons.delete(oldest);
  }
}

export function dropEndedPermissionDrafts(
  runtimeKey: string,
  sessionIDs: ReadonlySet<string>,
  pending: readonly { sessionID: string; id: string }[] = [],
): void {
  if (reasons.size === 0) return;
  const kept = new Set(pending.map(({ sessionID, id }) => draftKey(runtimeKey, sessionID, id)));
  for (const key of reasons.keys()) {
    const [runtime, sessionID] = key.split('\u0000');
    if (runtime === runtimeKey && sessionIDs.has(sessionID) && !kept.has(key)) reasons.delete(key);
  }
}
