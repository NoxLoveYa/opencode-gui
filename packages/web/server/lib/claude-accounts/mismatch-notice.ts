import type { AccountQueue } from '../shared/account-queue.js';
import { redactSecrets } from './errors.js';

export interface ClaudeAccountMismatch {
  selectedAccount: string;
  liveAccount: string | null;
}

export interface MismatchNoticeDependencies {
  accountQueue: AccountQueue;
  unavailable: () => boolean;
  ownFolder: () => Promise<boolean>;
  readRows: (options: { fresh: boolean }) => Promise<Array<{ id: string; label: string; active: boolean }>>;
  peekLive: () => Promise<{ hasLiveLogin: boolean; matchedCredentialId: string | null }>;
  hasSavedLogin: (credentialId: string) => boolean;
  announce: (mismatch: ClaudeAccountMismatch) => void;
  logger: Pick<Console, 'warn'>;
}

export const createMismatchNotice = ({ accountQueue, unavailable, ownFolder, readRows, peekLive, hasSavedLogin, announce, logger }: MismatchNoticeDependencies) => {
  let told: string | null = null;

  const look = async (again: boolean): Promise<void> => {
    if (unavailable()) return;
    const rows = await readRows({ fresh: true });
    const selected = rows.find((row) => row.active);
    const { hasLiveLogin, matchedCredentialId } = await peekLive();
    if (!selected || !hasLiveLogin || matchedCredentialId === selected.id || (matchedCredentialId === null && !hasSavedLogin(selected.id))) {
      told = null;
      return;
    }
    const key = `${selected.id} ${matchedCredentialId}`;
    if (told === key && !again) return;
    if (await ownFolder()) return;
    told = key;
    announce({ selectedAccount: selected.label, liveAccount: rows.find((row) => row.id === matchedCredentialId)?.label ?? null });
  };

  return ({ again = false }: { again?: boolean } = {}): Promise<void> => accountQueue(() => look(again)).catch((error: Error) => {
    logger.warn(`[claude-accounts] could not compare the selected account with the live login: ${redactSecrets(error.message)}`);
  });
};
