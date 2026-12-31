import type { AccountQueue } from '../shared/account-queue.js';
import { ClaudeAccountError, redactSecrets, toClaudeAccountError } from './errors.js';
import type { ClaudeAccountStore, PendingSwitch } from './store.js';
import type { ClaudeSwapper, SwitchOptions, SwitchOutcome } from './swap.js';

export const LIST_TIMEOUT_MS = 10_000;
export const ACTIVATE_TIMEOUT_MS = 30_000;
const LATE_ACTIVATION_MARGIN_MS = 5_000;

export type SwitchState = 'none' | 'applied' | 'settled' | 'unknown';

export const createOpenCodeDeadline = (shortenedMs?: number) => <Result>(ms: number, call: (signal: AbortSignal) => Promise<Result>): Promise<Result> => {
  const signal = AbortSignal.timeout(Math.max(0, Math.min(ms, shortenedMs ?? ms)));
  return Promise.race([
    call(signal),
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  ]);
};

export interface AccountSwitchDependencies {
  store: ClaudeAccountStore;
  getServices: () => ClaudeSwapper;
  accountQueue: AccountQueue;
  readRows: (options: { fresh: boolean; budgetMs?: number | undefined }) => Promise<Array<{ id: string; active: boolean }>>;
  activate: (credentialId: string) => Promise<void>;
  hasSavedLogin: (credentialId: string) => boolean;
  unavailable: () => boolean;
  requireAvailable: () => void;
  now: () => number;
  logger: Pick<Console, 'warn'>;
}

export interface AccountChange {
  replaceUnsaved?: boolean;
  expectLiveCredentialId?: SwitchOptions['onlyIfLiveCredentialId'];
  cancelled?: AbortSignal | undefined;
  activate?: boolean;
}

export const createAccountSwitch = ({ store, getServices, accountQueue, readRows, activate, hasSavedLogin, unavailable, requireAvailable, now, logger }: AccountSwitchDependencies) => {
  const deadlineIn = (budgetMs: number | undefined): number | undefined => (budgetMs === undefined ? undefined : now() + budgetMs);
  const describeFailure = (error: Error | string): string => redactSecrets(error instanceof Error ? error.message : error);

  const activeRowId = async (budgetMs?: number): Promise<string | null> => (
    (await readRows({ fresh: true, budgetMs })).find((row) => row.active)?.id ?? null
  );

  const settlePending = async ({ budgetMs }: { budgetMs?: number | undefined } = {}): Promise<SwitchState> => {
    if (unavailable()) return 'none';
    const pending = store.readSwitch();
    if (!pending) return 'none';
    const deadline = deadlineIn(budgetMs);
    try {
      const active = await activeRowId(budgetMs);
      const swapper = getServices();
      const { matchedCredentialId: live } = await swapper.peekLive();
      const between = [pending.target, pending.from];
      if (live === null || !between.includes(live)) {
        store.clearSwitch();
        return 'settled';
      }
      const refused = active === pending.previousRow && active !== pending.target;
      if (refused && pending.from === null && pending.backup) {
        await swapper.restoreBackup(pending.backup, { onlyIfLiveCredentialId: pending.target });
      } else {
        const wanted = active && hasSavedLogin(active) ? active : refused ? pending.from : live;
        if (wanted !== null && wanted !== live) await swapper.switchTo(wanted, { onlyIfLiveCredentialId: between, deadline });
      }
      if (active === pending.target || now() >= pending.at + ACTIVATE_TIMEOUT_MS + LATE_ACTIVATION_MARGIN_MS) store.clearSwitch();
      return active === pending.target ? 'applied' : 'settled';
    } catch (error) {
      logger.warn(`[claude-accounts] could not settle a switch yet: ${toClaudeAccountError(error instanceof Error ? error : String(error)).message}`);
      return 'unknown';
    }
  };

  let settling: Promise<SwitchState> | null = null;
  const settleSwitch = (): Promise<SwitchState> => {
    if (settling) return settling;
    if (!store.readSwitch()) return Promise.resolve('none');
    settling = accountQueue(() => settlePending()).finally(() => { settling = null; });
    return settling;
  };

  const journaledSwap = async (target: string, previousRow: string | null, options: SwitchOptions): Promise<SwitchOutcome> => {
    const swapper = getServices();
    const { matchedCredentialId: from } = await swapper.peekLive();
    const pending: PendingSwitch = { target, from, previousRow, backup: null, at: now() };
    const stillOpen = store.readSwitch();
    const keepOlder = () => (stillOpen ? store.writeSwitch(stillOpen) : store.clearSwitch());
    store.writeSwitch(pending);
    try {
      const swap = await swapper.switchTo(target, { ...options, onBackup: (backup) => store.writeSwitch({ ...pending, backup }) });
      if (swap.skipped) keepOlder();
      return swap;
    } catch (error) {
      keepOlder();
      throw error;
    }
  };

  const undoSwap = async (): Promise<boolean> => {
    const pending = store.readSwitch();
    if (!pending || (pending.from === null && !pending.backup)) return false;
    if (await settlePending() === 'unknown') return false;
    store.clearSwitch();
    return true;
  };

  const changeAccount = async (target: string, { replaceUnsaved, expectLiveCredentialId, cancelled, activate: activatesRow = true }: AccountChange = {}): Promise<{ skipped: boolean }> => {
    requireAvailable();
    if (cancelled?.aborted) return { skipped: true };
    await settlePending();
    const previousRow = await activeRowId();
    const options: SwitchOptions = { onlyIfLiveCredentialId: expectLiveCredentialId, cancelled };
    if (replaceUnsaved !== undefined) options.replaceUnsaved = replaceUnsaved;
    const swap = await journaledSwap(target, previousRow, options);
    if (swap.skipped) return { skipped: true };
    if (cancelled?.aborted && (!swap.writtenFingerprint || await undoSwap())) {
      store.clearSwitch();
      return { skipped: true };
    }
    if (!activatesRow) {
      store.clearSwitch();
      return { skipped: false };
    }
    try {
      await activate(target);
    } catch {
      const state = await settlePending();
      if (state === 'unknown') {
        throw new ClaudeAccountError('switch-unconfirmed', 'OpenChamber could not confirm which account OpenCode switched to. This computer keeps the login of the account being switched to, and matches it to OpenCode\'s choice as soon as OpenCode answers.', { status: 502 });
      }
      if (state !== 'applied') throw new ClaudeAccountError('activate-failed', 'OpenCode did not take the account.', { status: 502 });
    }
    if (cancelled?.aborted && previousRow && previousRow !== target) {
      try {
        await activate(previousRow);
      } catch (error) {
        logger.warn(`[claude-accounts] could not re-activate the previous account: ${describeFailure(error instanceof Error ? error : String(error))}`);
      }
      store.writeSwitch({ target, from: swap.previousCredentialId, previousRow, backup: null, at: now() });
      await settlePending();
      return { skipped: true };
    }
    store.clearSwitch();
    return { skipped: false };
  };

  return { activeRowId, changeAccount, journaledSwap, settlePending, settleSwitch };
};
