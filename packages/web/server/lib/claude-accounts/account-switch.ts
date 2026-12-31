import { ClaudeAccountError, redactSecrets } from './errors.js';
import type { ClaudeSwapper, SwitchOptions } from './swap.js';

export const LIST_TIMEOUT_MS = 10_000;
export const ACTIVATE_TIMEOUT_MS = 10_000;
const VERIFY_MIN_MS = 1_000;

export const bounded = <Result>(ms: number, call: (signal: AbortSignal) => Promise<Result>): Promise<Result> => {
  const signal = AbortSignal.timeout(Math.max(0, ms));
  return Promise.race([
    call(signal),
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  ]);
};

export interface AccountSwitchDependencies {
  getServices: () => ClaudeSwapper;
  readRows: (options: { fresh: boolean; budgetMs?: number | undefined }) => Promise<Array<{ id: string; active: boolean }>>;
  activate: (credentialId: string, budgetMs?: number) => Promise<void>;
  requireAvailable: () => void;
  requireSharedFolder: (budgetMs?: number) => Promise<void>;
  now: () => number;
  logger: Pick<Console, 'warn'>;
  changed: () => void;
}

export interface AccountChange {
  replaceUnsaved?: boolean;
  expectLiveCredentialId?: SwitchOptions['onlyIfLiveCredentialId'];
  cancelled?: AbortSignal | undefined;
  deadline?: number | undefined;
  folderChecked?: boolean;
}

const unconfirmed = (message: string) => new ClaudeAccountError('activate-failed', message, { status: 502 });

export const createAccountSwitch = ({ getServices, readRows, activate, requireAvailable, requireSharedFolder, now, logger, changed }: AccountSwitchDependencies) => {
  const remaining = (deadline: number | undefined): number | undefined => (deadline === undefined ? undefined : Math.max(0, deadline - now()));

  const activeRowId = async (budgetMs?: number): Promise<string | null> => (
    (await readRows({ fresh: true, budgetMs })).find((row) => row.active)?.id ?? null
  );

  const selectAgain = async (credentialId: string): Promise<void> => {
    try {
      await activate(credentialId);
    } catch (error) {
      logger.warn(`[claude-accounts] could not select the previous account again: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
    }
  };

  const select = async (target: string, deadline: number | undefined, giveBack: () => Promise<void>): Promise<void> => {
    const refused = () => unconfirmed('OpenCode did not confirm the account switch. Claude keeps the login it had.');
    if (remaining(deadline) === 0) throw refused();
    const answered = await activate(target, remaining(deadline)).then(() => true, () => false);
    const active = await activeRowId(remaining(deadline)).catch(() => undefined);
    if (active === target) return;
    if (answered && active === undefined) await giveBack();
    throw refused();
  };

  const move = async (target: string, { replaceUnsaved, expectLiveCredentialId, cancelled, deadline }: AccountChange): Promise<{ skipped: boolean }> => {
    const swapper = getServices();
    const options: SwitchOptions = { deadline, cancelled, onlyIfLiveCredentialId: expectLiveCredentialId };
    if (replaceUnsaved !== undefined) options.replaceUnsaved = replaceUnsaved;
    if (!await swapper.canSwitch(target, options)) return { skipped: true };

    const previous = await activeRowId(remaining(deadline));
    if (cancelled?.aborted) return { skipped: true };
    const selects = previous !== target;
    const giveBack = async (): Promise<void> => {
      if (selects && previous !== null) await selectAgain(previous);
    };
    if (selects) await select(target, deadline, giveBack);

    let skipped: boolean;
    try {
      ({ skipped } = await swapper.switchTo(target, options));
    } catch (error) {
      await giveBack();
      throw error;
    }
    if (skipped) {
      await giveBack();
      return { skipped: true };
    }
    const budgetMs = deadline === undefined ? undefined : Math.max(VERIFY_MIN_MS, deadline - now());
    if (await activeRowId(budgetMs).catch(() => target) !== target) throw unconfirmed('OpenCode selected another Claude account while this one was being switched to.');
    return { skipped: false };
  };

  const changeAccount = async (target: string, change: AccountChange = {}): Promise<{ skipped: boolean }> => {
    requireAvailable();
    if (change.cancelled?.aborted) return { skipped: true };
    if (!change.folderChecked) await requireSharedFolder(remaining(change.deadline));
    try {
      return await move(target, change);
    } finally {
      changed();
    }
  };

  return { activeRowId, changeAccount, selectAgain };
};
