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
