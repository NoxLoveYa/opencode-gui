export const RECENT_SWITCH_MS = 60_000;

export const createExhaustionRegistry = ({ now = Date.now }: { now?: () => number } = {}) => {
  const exhaustedUntil = new Map<string, number>();
  const switchedAt = new Map<string, number>();

  return {
    markExhausted: (credentialId: string, until: number) => {
      if (Number.isFinite(until)) exhaustedUntil.set(credentialId, until);
    },
    isExhausted: (credentialId: string): boolean => {
      const until = exhaustedUntil.get(credentialId);
      if (until === undefined) return false;
      if (until > now()) return true;
      exhaustedUntil.delete(credentialId);
      return false;
    },
    noteSwitch: (credentialId: string) => {
      switchedAt.set(credentialId, now());
      exhaustedUntil.delete(credentialId);
    },
    recentSwitchAt: (credentialId: string): number | undefined => {
      const at = switchedAt.get(credentialId);
      if (at === undefined) return undefined;
      if (now() - at > RECENT_SWITCH_MS) {
        switchedAt.delete(credentialId);
        return undefined;
      }
      return at;
    },
    forget: (credentialId: string) => {
      exhaustedUntil.delete(credentialId);
      switchedAt.delete(credentialId);
    },
  };
};

export type ExhaustionRegistry = ReturnType<typeof createExhaustionRegistry>;
