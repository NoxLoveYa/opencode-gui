
import { z } from 'zod';

import { hasErrorCode } from './errors.js';
import type { UsageReading } from './store.js';

type WindowReading = NonNullable<UsageReading['fiveHour']>;
type WindowKey = 'fiveHour' | 'weekly';

export interface GuardSettings {
  enabled: boolean;
  fiveHour: number;
  weekly: number;
}

interface OverWindow extends WindowReading {
  key: WindowKey;
  label: '5h' | 'week';
  setting: WindowKey;
  endsAt: number;
}

export type UsageFetchResult =
  | { ok: true; readAt?: number; fiveHour: WindowReading | null; weekly: WindowReading | null }
  | { ok: false; errorKind: string; retryAfterMs?: number | undefined; cause?: string | undefined };

export type GuardEvent =
  | { kind: 'unprotected'; reason: 'unreadable' | 'unsaved' }
  | { kind: 'switched'; reason?: 'unreadable'; fromAccount: string | null; toAccount: string; window: string | null; percent: number | null }
  | { kind: 'all-over'; window: string; percent: number };

export interface GuardDecision {
  outcome: string;
  nextPollMs?: number | undefined;
  toCredentialId?: string;
  reason?: 'unreadable';
}

export interface GuardAccount {
  id: string;
  label: string;
}

export interface GuardExhaustion {
  isExhausted: (id: string) => boolean;
  markExhausted: (id: string, until: number) => void;
  noteSwitch: (id: string) => void;
}

export const MIN_FETCH_INTERVAL_MS = 60_000;
const NEAR_MARGIN = 5;
export const FAR_FETCH_INTERVAL_MS = 3 * 60_000;
const FAR_MARGIN = 15;
const MAX_BACKOFF_MS = 10 * 60_000;
export const LIVE_MAX_BACKOFF_MS = 90_000;
export const MAX_LIVE_READING_AGE_MS = 3 * 60_000;
export const FAR_LIVE_READING_AGE_MS = 10.5 * 60_000;
export const EXPIRED_RETRY_MS = 15_000;
export const CANDIDATE_UNDER_MAX_AGE_MS = 30 * 60_000;
export const UNKNOWN_RESET_MS = 6 * 60 * 60_000;
export const SWITCH_COOLDOWN_MS = 2 * 60_000;
const SWITCH_RETRY_BASE_MS = 2 * 60_000;
export const SWITCH_RETRY_MAX_MS = 30 * 60_000;
const UNKNOWN_ROUND_GAP_MS = 150_000;
export const FAILSAFE_SWITCH_PAUSE_MS = 15 * 60_000;
export const MANUAL_HOLD_MS = 10 * 60_000;
export const ROUND_TIMEOUT_MS = 45_000;

const MIN_THRESHOLD = 50;
const MAX_THRESHOLD = 100;

const WINDOWS: ReadonlyArray<Pick<OverWindow, 'key' | 'label' | 'setting'>> = [
  { key: 'fiveHour', label: '5h', setting: 'fiveHour' },
  { key: 'weekly', label: 'week', setting: 'weekly' },
];

const BACKOFF_KINDS = new Set(['rate-limited', 'http', 'network', 'invalid']);

const thresholdSchema = z.number().int().min(MIN_THRESHOLD).max(MAX_THRESHOLD).catch(MAX_THRESHOLD);
const guardSettingsSchema = z.object({
  claudeUsageGuardEnabled: z.boolean().catch(false),
  claudeUsageGuardFiveHour: thresholdSchema,
  claudeUsageGuardWeekly: thresholdSchema,
});

export interface GuardSettingsSource {
  claudeUsageGuardEnabled?: unknown;
  claudeUsageGuardFiveHour?: unknown;
  claudeUsageGuardWeekly?: unknown;
}

export const normalizeGuardSettings = (settings: GuardSettingsSource | null | undefined): GuardSettings => {
  const parsed = guardSettingsSchema.parse(settings ?? {});
  return { enabled: parsed.claudeUsageGuardEnabled, fiveHour: parsed.claudeUsageGuardFiveHour, weekly: parsed.claudeUsageGuardWeekly };
};

const overWindows = (entry: UsageReading | null | undefined, settings: GuardSettings): OverWindow[] => WINDOWS.flatMap((window) => {
  const reading = entry?.[window.key];
  if (!entry || !reading || reading.percent < settings[window.setting]) return [];
  return [{ ...window, ...reading, endsAt: reading.resetsAt ?? entry.readAt + UNKNOWN_RESET_MS }];
});

const blockingWindows = (entry: UsageReading | null | undefined, settings: GuardSettings, at: number): OverWindow[] => overWindows(entry, settings).filter((window) => window.endsAt > at);

const hasData = (entry: UsageReading | null | undefined): entry is UsageReading => Boolean(entry && (entry.fiveHour || entry.weekly));

const classify = (entry: UsageReading | null | undefined, settings: GuardSettings, at: number, underMaxAge = Infinity): 'over' | 'under' | 'unknown' => {
  if (blockingWindows(entry, settings, at).length > 0) return 'over';
  return hasData(entry) && entry.readAt <= at && at - entry.readAt <= underMaxAge ? 'under' : 'unknown';
};

const isNearThreshold = (entry: UsageReading | null | undefined, settings: GuardSettings): boolean => WINDOWS.some((window) => {
  const reading = entry?.[window.key];
  return Boolean(entry && reading && reading.percent >= settings[window.setting] - NEAR_MARGIN
    && (reading.resetsAt === null || reading.resetsAt > entry.readAt));
});

const isFarBelowThreshold = (entry: UsageReading | null | undefined, settings: GuardSettings): boolean => hasData(entry)
  && WINDOWS.every((window) => {
    const reading = entry[window.key];
    return !reading || reading.percent <= settings[window.setting] - FAR_MARGIN;
  });

const liveFetchInterval = (entry: UsageReading | null | undefined, settings: GuardSettings): number =>
  (isFarBelowThreshold(entry, settings) ? FAR_FETCH_INTERVAL_MS : MIN_FETCH_INTERVAL_MS);

const liveTrustMs = (entry: UsageReading | null | undefined, settings: GuardSettings): number => (isFarBelowThreshold(entry, settings) ? FAR_LIVE_READING_AGE_MS : MAX_LIVE_READING_AGE_MS);

const rotateAfter = (accounts: GuardAccount[], currentId: string): GuardAccount[] => {
  const start = accounts.findIndex((account) => account.id === currentId);
  return start === -1 ? accounts : [...accounts.slice(start + 1), ...accounts.slice(0, start)];
};

const NO_EXHAUSTION: GuardExhaustion = {
  isExhausted: () => false,
  markExhausted: () => {},
  noteSwitch: () => {},
};

export interface UsageGuardDependencies {
  now?: () => number;
  getSettings: () => Promise<GuardSettingsSource | null> | GuardSettingsSource | null;
  isAvailable: () => boolean;
  listAccounts: () => Promise<GuardAccount[]>;
  peekLive: () => Promise<{ credentialId: string | null; unsaved: boolean }>;
  fetchUsage: (credentialId: string, options: { live: boolean; maxAgeMs: number; ignorePause: boolean }) => Promise<UsageFetchResult>;
  switchTo: (credentialId: string, options: { expectLiveCredentialId: string }) => Promise<{ skipped: boolean }>;
  announce?: (event: GuardEvent) => void;
  loadReadings?: () => Record<string, UsageReading>;
  saveReading?: (credentialId: string, reading: UsageReading) => void;
  exhaustion?: GuardExhaustion;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  logger?: { info?: (message: string) => void; warn: (message: string) => void };
}

export const createUsageGuard = ({
  now = Date.now,
  getSettings,
  isAvailable,
  listAccounts,
  peekLive,
  fetchUsage,
  switchTo,
  announce = () => {},
  loadReadings = () => ({}),
  saveReading = () => {},
  exhaustion = NO_EXHAUSTION,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  logger = console,
}: UsageGuardDependencies) => {
  const usage = new Map<string, UsageReading>(Object.entries(loadReadings()));
  const gates = new Map<string, { setAt: number; nextAt: number; failures: number; expiredStreak: number; pausedUntil?: number }>();
  let lastSwitchAt = -Infinity;
  let switchFailures = 0;
  let switchRetryAt = 0;
  let holdUntil = 0;
  let lastFailSafeAt = -Infinity;
  let unknownSince: number | null = null;
  let unknownCredential: string | null = null;
  const checkedSpells = new Map<'switch' | 'notice', number>();
  let lastLiveRoundAt = -Infinity;
  let notice: { clearAt: number | null } | null = null;
  let unprotected: 'unreadable' | 'unsaved' | null = null;
  let running: Promise<GuardDecision & { polling: boolean }> | null = null;

  const seconds = (ms: number) => `${Math.round(ms / 1000)}s`;

  const setUnprotected = (reason: 'unreadable' | 'unsaved'): void => {
    if (unprotected === null) announce({ kind: 'unprotected', reason });
    if (unprotected !== reason) logger.warn(`[claude-accounts] usage guard is not protecting the live account: ${reason}`);
    unprotected = reason;
  };

  const clearUnprotected = () => {
    if (unprotected !== null) logger.info?.('[claude-accounts] usage guard is protecting the live account again');
    unprotected = null;
  };

  const readUsage = async (credentialId: string, { live, settings, ignorePause = false }: { live: boolean; settings: GuardSettings; ignorePause?: boolean }): Promise<UsageReading | null> => {
    let gate = gates.get(credentialId);
    // A gate set after now means the clock was set back, and its time cannot be trusted.
    if (!ignorePause && gate && now() >= gate.setAt && now() < gate.nextAt) return usage.get(credentialId) ?? null;

    const interval = (entry: UsageReading | null | undefined) => (live ? liveFetchInterval(entry, settings) : MIN_FETCH_INTERVAL_MS);
    const ask = (maxAgeMs: number): Promise<UsageFetchResult> => fetchUsage(credentialId, { live, maxAgeMs, ignorePause })
      .catch((error: Error): UsageFetchResult => ({
        ok: false,
        errorKind: 'network',
        cause: z.string().safeParse(hasErrorCode(error) ? error.code : undefined).data ?? 'threw',
      }));
    const keep = (read: Extract<UsageFetchResult, { ok: true }>): UsageReading => {
      const entry: UsageReading = { fiveHour: read.fiveHour, weekly: read.weekly, readAt: read.readAt ?? now() };
      usage.set(credentialId, entry);
      if (live && hasData(entry)) unknownSince = null;
      try {
        saveReading(credentialId, entry);
      } catch {
        logger.warn('[claude-accounts] usage guard could not keep a reading');
      }
      return entry;
    };
    let result = await ask(interval(usage.get(credentialId)));
    if (result.ok && !ignorePause) {
      // Another reader's reading was accepted at the previous reading's interval, and may be too old for its own.
      const shared: UsageReading = { fiveHour: result.fiveHour, weekly: result.weekly, readAt: result.readAt ?? now() };
      if (now() - shared.readAt >= interval(shared)) {
        keep(result);
        gate = undefined;
        result = await ask(interval(shared));
      }
    }
    if (ignorePause && !result.ok) return null;
    const at = now();
    const paused = !result.ok && result.errorKind === 'rate-limited' ? result.retryAfterMs ?? 0 : 0;
    const pauseKnown = paused > 0 && (gate?.pausedUntil ?? 0) > at;
    let nextAt: number;
    if (result.ok) {
      const entry = keep(result);
      nextAt = entry.readAt + interval(entry);
      gates.set(credentialId, { setAt: at, nextAt, failures: 0, expiredStreak: 0 });
    } else if (paused > 0) {
      nextAt = at + Math.min(paused, MIN_FETCH_INTERVAL_MS);
      gates.set(credentialId, { setAt: at, nextAt, failures: gate?.failures ?? 0, expiredStreak: 0, pausedUntil: at + paused });
    } else if (BACKOFF_KINDS.has(result.errorKind)) {
      const failures = (gate?.failures ?? 0) + 1;
      nextAt = at + Math.min(MIN_FETCH_INTERVAL_MS * 2 ** failures, live ? LIVE_MAX_BACKOFF_MS : MAX_BACKOFF_MS);
      gates.set(credentialId, { setAt: at, nextAt, failures, expiredStreak: 0 });
    } else {
      const expiredStreak = live && result.errorKind === 'expired' ? (gate?.expiredStreak ?? 0) + 1 : 0;
      nextAt = at + (expiredStreak === 1 ? EXPIRED_RETRY_MS : MIN_FETCH_INTERVAL_MS);
      gates.set(credentialId, { setAt: at, nextAt, failures: gate?.failures ?? 0, expiredStreak });
    }
    if (live && !result.ok) {
      unknownSince ??= at;
      const asked = result.retryAfterMs !== undefined && Number.isFinite(result.retryAfterMs) ? `, retry-after ${seconds(result.retryAfterMs)}` : '';
      const cause = result.cause ? `, cause ${result.cause}` : '';
      if (!pauseKnown) logger.warn(`[claude-accounts] usage guard could not read the live account's usage: ${result.errorKind}${asked}${cause}, next try in ${seconds(paused || nextAt - at)}`);
    }
    return usage.get(credentialId) ?? null;
  };

  const readableAfterAll = async (before: 'switch' | 'notice', credentialId: string, settings: GuardSettings): Promise<boolean> => {
    if (unknownSince === null || checkedSpells.get(before) === unknownSince) return false;
    checkedSpells.set(before, unknownSince);
    return hasData(await readUsage(credentialId, { live: true, settings, ignorePause: true }));
  };

  const clearTimeOf = (accounts: GuardAccount[], settings: GuardSettings): number | null => {
    const frees: number[] = [];
    for (const account of accounts) {
      const ends = blockingWindows(usage.get(account.id), settings, now()).map((window) => window.endsAt);
      if (ends.length === 0) return null;
      frees.push(Math.max(...ends));
    }
    return frees.length === 0 ? null : Math.min(...frees);
  };

  const chooseTarget = async (accounts: GuardAccount[], currentId: string, settings: GuardSettings, { failSafe = false }: { failSafe?: boolean } = {}): Promise<GuardAccount | null> => {
    const underMaxAge = failSafe ? MAX_LIVE_READING_AGE_MS : CANDIDATE_UNDER_MAX_AGE_MS;
    let unknown: GuardAccount | null = null;
    for (const candidate of rotateAfter(accounts, currentId)) {
      if (candidate.id === currentId || exhaustion.isExhausted(candidate.id)) continue;
      if (classify(usage.get(candidate.id), settings, now()) === 'over') continue;
      const kind = classify(await readUsage(candidate.id, { live: false, settings }), settings, now(), underMaxAge);
      if (kind === 'over') continue;
      if (kind === 'under') {
        if (failSafe && isNearThreshold(usage.get(candidate.id), settings)) continue;
        return candidate;
      }
      if (!failSafe) unknown ??= candidate;
    }
    return unknown;
  };

  const chooseFailSafeTarget = async (accounts: GuardAccount[], currentId: string, settings: GuardSettings): Promise<GuardAccount | null> => {
    const at = now();
    if (at < holdUntil || at - lastSwitchAt < SWITCH_COOLDOWN_MS || at < switchRetryAt || at - lastFailSafeAt < FAILSAFE_SWITCH_PAUSE_MS) return null;
    return chooseTarget(accounts, currentId, settings, { failSafe: true });
  };

  const switchAway = async ({ settings, accounts, attempt, currentId, target, window }: {
    settings: GuardSettings;
    accounts: GuardAccount[];
    attempt: number;
    currentId: string;
    target: GuardAccount;
    window: OverWindow | null;
  }): Promise<GuardDecision> => {
    let result: { skipped: boolean };
    try {
      result = await switchTo(target.id, { expectLiveCredentialId: currentId });
    } catch (error) {
      switchFailures += 1;
      switchRetryAt = now() + Math.min(SWITCH_RETRY_BASE_MS * 2 ** (switchFailures - 1), SWITCH_RETRY_MAX_MS);
      logger.warn(`[claude-accounts] usage guard could not switch: ${hasErrorCode(error) ? error.code : 'error'}`);
      return { outcome: 'switch-failed' };
    }
    if (result.skipped) return attempt < 2 ? evaluate(settings, accounts, attempt + 1) : { outcome: 'skipped' };

    lastSwitchAt = now();
    unknownSince = null;
    switchFailures = 0;
    switchRetryAt = 0;
    notice = null;
    exhaustion.noteSwitch(target.id);
    const from = accounts.find((account) => account.id === currentId);
    if (window) {
      logger.info?.(`[claude-accounts] usage guard switched from "${from?.label ?? currentId}" to "${target.label}": ${window.label} usage ${Math.floor(window.percent)}%`);
      announce({
        kind: 'switched',
        fromAccount: from?.label ?? null,
        toAccount: target.label,
        window: window.label,
        percent: Math.floor(window.percent),
      });
      return { outcome: 'switched', toCredentialId: target.id };
    }
    lastFailSafeAt = now();
    unprotected = null;
    logger.info?.(`[claude-accounts] usage guard switched from "${from?.label ?? currentId}" to "${target.label}": usage of the live account could not be read`);
    announce({ kind: 'switched', reason: 'unreadable', fromAccount: from?.label ?? null, toAccount: target.label, window: null, percent: null });
    return { outcome: 'switched', toCredentialId: target.id, reason: 'unreadable' };
  };

  const evaluate = async (settings: GuardSettings, accounts: GuardAccount[], attempt: number): Promise<GuardDecision> => {
    const live = await peekLive();
    if (live.unsaved || !live.credentialId || !accounts.some((account) => account.id === live.credentialId)) {
      setUnprotected('unsaved');
      return { outcome: 'live-unsaved' };
    }
    const currentId = live.credentialId;
    if (unknownCredential !== currentId || now() - lastLiveRoundAt > UNKNOWN_ROUND_GAP_MS) unknownSince = null;
    unknownCredential = currentId;
    lastLiveRoundAt = now();
    const entry = await readUsage(currentId, { live: true, settings });
    const over = blockingWindows(entry, settings, now());
    if (over.length === 0) {
      if (!hasData(entry) || entry.readAt > now() || now() - entry.readAt > liveTrustMs(entry, settings)) {
        if (gates.get(currentId)?.expiredStreak === 1) return { outcome: 'live-unknown', nextPollMs: EXPIRED_RETRY_MS };
        unknownSince ??= now();
        const remaining = unknownSince + MAX_LIVE_READING_AGE_MS - now();
        const failSafe = remaining <= 0 ? await chooseFailSafeTarget(accounts, currentId, settings) : null;
        if (failSafe) {
          if (await readableAfterAll('switch', currentId, settings)) return evaluate(settings, accounts, attempt);
          const result = await switchAway({ settings, accounts, attempt, currentId, target: failSafe, window: null });
          if (result.outcome === 'switch-failed') setUnprotected('unreadable');
          return result;
        }
        const paused = (gates.get(currentId)?.pausedUntil ?? 0) > now();
        if (unprotected === null && paused && await readableAfterAll('notice', currentId, settings)) return evaluate(settings, accounts, attempt);
        setUnprotected('unreadable');
        return remaining > 0 && remaining < MIN_FETCH_INTERVAL_MS ? { outcome: 'live-unknown', nextPollMs: remaining } : { outcome: 'live-unknown' };
      }
      clearUnprotected();
      notice = null;
      return { outcome: 'below' };
    }
    clearUnprotected();
    const window = over[0];
    if (!window) return { outcome: 'below' };
    exhaustion.markExhausted(currentId, Math.max(...over.map((item) => item.endsAt)));
    if (now() < holdUntil) return { outcome: 'manual-hold' };
    if (now() - lastSwitchAt < SWITCH_COOLDOWN_MS) return { outcome: 'cooldown' };
    if (now() < switchRetryAt) return { outcome: 'switch-backoff' };

    const target = await chooseTarget(accounts, currentId, settings);
    if (!target) {
      const first = notice === null;
      notice = { clearAt: clearTimeOf(accounts, settings) };
      if (first) announce({ kind: 'all-over', window: window.label, percent: Math.floor(window.percent) });
      return { outcome: 'all-over' };
    }

    return switchAway({ settings, accounts, attempt, currentId, target, window });
  };

  const run = async (): Promise<GuardDecision & { polling: boolean }> => {
    let read: GuardSettingsSource | null;
    try {
      read = await getSettings();
    } catch {
      return { polling: true, outcome: 'settings-unreadable' };
    }
    const settings = normalizeGuardSettings(read);
    if (!settings.enabled) {
      notice = null;
      unprotected = null;
      return { polling: false, outcome: 'disabled' };
    }
    if (!isAvailable()) return { polling: false, outcome: 'unavailable' };
    const accounts = await listAccounts();
    if (accounts.length < 2) return { polling: false, outcome: 'few-accounts' };
    for (const credentialId of [...usage.keys()]) {
      if (!accounts.some((account) => account.id === credentialId)) forget(credentialId);
    }
    const decision = await evaluate(settings, accounts, 1);
    return { polling: true, ...decision };
  };

  const tick = (): Promise<GuardDecision & { polling: boolean }> => {
    if (running) return running;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<GuardDecision & { polling: boolean }>((resolve) => {
      timer = setTimer(() => {
        logger.warn('[claude-accounts] usage guard round took too long and was given up');
        resolve({ polling: true, outcome: 'timeout' });
      }, ROUND_TIMEOUT_MS);
      timer.unref?.();
    });
    const round = Promise.race([run(), timeout]).finally(() => {
      if (timer !== undefined) clearTimer(timer);
      if (running === round) running = null;
    });
    running = round;
    return round;
  };

  function forget(credentialId: string): void {
    usage.delete(credentialId);
    gates.delete(credentialId);
  }

  const noteManualSwitch = async (credentialId: string): Promise<void> => {
    const settings = normalizeGuardSettings(await Promise.resolve(getSettings()).catch(() => null));
    if (settings.enabled && blockingWindows(usage.get(credentialId), settings, now()).length > 0) {
      holdUntil = now() + MANUAL_HOLD_MS;
    }
  };

  const getView = () => {
    if (notice && notice.clearAt !== null && now() >= notice.clearAt) notice = null;
    return {
      usage: Object.fromEntries([...usage].map(([credentialId, { fiveHour, weekly, readAt }]) => [credentialId, { fiveHour, weekly, readAt }])),
      allOver: notice !== null,
      unprotected,
    };
  };

  return { tick, getView, forget, noteManualSwitch };
};
