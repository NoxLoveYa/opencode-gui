import { z } from 'zod';

import { ClaudeAccountError } from './errors.js';
import type { createClaudeFiles } from './claude-files.js';
import { fingerprintOf, type ClaudeAiOauth, type JsonRecord } from './login.js';
import { deriveIdentity, sameAccount, type AccountIdentity, type AccountIndex, type ClaudeAccountStore, type StoredLogin } from './store.js';

const expiresAtSchema = z.number().finite();

const expiryOf = (login: ClaudeAiOauth | null | undefined): number => expiresAtSchema.safeParse(login?.expiresAt).data ?? -Infinity;

interface LiveState {
  login: { claudeAiOauth: ClaudeAiOauth; mtimeMs: number } | null;
  oauthAccount: JsonRecord | null;
  identity: AccountIdentity | null;
  fingerprint: string | null;
  matchedCredentialId: string | null;
  unsavedLive: boolean;
  identityStale: boolean;
}

export interface SwitchOptions {
  deadline?: number | undefined;
  replaceUnsaved?: boolean;
  onlyIfLiveCredentialId?: string | null | Array<string | null> | undefined;
  cancelled?: AbortSignal | undefined;
}

export interface SwitchOutcome {
  previousCredentialId: string | null;
  writtenFingerprint: string | null;
  skipped: boolean;
}

export interface SyncOutcome {
  liveIdentity: AccountIdentity | null;
  matchedCredentialId: string | null;
  synced: boolean;
  identityStale: boolean;
  unsavedLive: boolean;
}

export const createClaudeSwapper = ({ files, store, now = Date.now }: {
  files: ReturnType<typeof createClaudeFiles>;
  store: ClaudeAccountStore;
  now?: () => number;
}) => {
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  };

  const lockTimeout = () => new ClaudeAccountError('lock-timeout', 'Claude Code is refreshing its login. Try again in a moment.', { status: 409 });
  const assertBeforeDeadline = (deadline: number | undefined): void => {
    if (deadline !== undefined && now() >= deadline) throw lockTimeout();
  };

  const readLive = async (index: AccountIndex): Promise<LiveState> => {
    const login = await files.readLiveLogin();
    const oauthAccount = files.readOauthAccount();
    const identity = login ? deriveIdentity(login.claudeAiOauth, oauthAccount) : null;
    const fingerprint = login ? fingerprintOf(login.claudeAiOauth) : null;
    const tokenOwner = store.findByFingerprint(index, fingerprint);
    const identityOwner = identity ? store.findMatch(index, identity) : null;
    const ambiguous = login !== null && tokenOwner === null && identityOwner !== null
      && index.liveCredentialId !== null && index.liveCredentialId in index.accounts
      && identityOwner !== index.liveCredentialId;
    const owner = ambiguous ? null : tokenOwner ?? identityOwner;
    return {
      login,
      oauthAccount,
      identity,
      fingerprint,
      matchedCredentialId: owner,
      unsavedLive: login !== null && owner === null,
      identityStale: tokenOwner !== null && tokenOwner !== identityOwner,
    };
  };

  const healIdentity = async (index: AccountIndex, live: LiveState, deadline: number | undefined): Promise<LiveState> => {
    if (!live.identityStale || live.matchedCredentialId === null) return live;
    const stored = store.readLogin(live.matchedCredentialId);
    const storedOauthAccount = stored?.oauthAccount;
    if (!storedOauthAccount) return live;
    try {
      await files.withConfigLock(() => files.writeOauthAccount(storedOauthAccount), { deadline });
    } catch {
      return live;
    }
    return readLive(index);
  };

  const saveLiveTo = (credentialId: string, live: LiveState) => {
    if (!live.login) throw new ClaudeAccountError('no-live-login', 'No Claude login is active on this computer.', { status: 409 });
    return store.saveAccount(credentialId, { claudeAiOauth: live.login.claudeAiOauth, oauthAccount: live.oauthAccount });
  };

  const missingLogin = (credentialId: string) => new ClaudeAccountError(
    'claude-login-missing',
    'No Claude login is saved for this account yet. Sign in first.',
    { status: 409, credentialId },
  );

  const peekLive = async () => {
    const index = store.readIndex();
    const live = await readLive(index);
    return {
      index,
      liveIdentity: live.identity,
      hasLiveLogin: Boolean(live.login),
      matchedCredentialId: live.matchedCredentialId,
      identityStale: live.identityStale,
      unsavedLive: live.unsavedLive,
    };
  };

  const peekLiveAccess = async () => {
    const live = await readLive(store.readIndex());
    return {
      matchedCredentialId: live.matchedCredentialId,
      unsavedLive: live.unsavedLive,
      access: live.login ? { accessToken: live.login.claudeAiOauth.accessToken, expiresAt: expiresAtSchema.safeParse(live.login.claudeAiOauth.expiresAt).data } : null,
    };
  };

  const skips = (live: LiveState, { cancelled, onlyIfLiveCredentialId }: SwitchOptions): boolean => Boolean(
    cancelled?.aborted
    || (onlyIfLiveCredentialId !== undefined && !(Array.isArray(onlyIfLiveCredentialId) ? onlyIfLiveCredentialId : [onlyIfLiveCredentialId]).includes(live.matchedCredentialId)),
  );

  const assertReplaceable = (live: LiveState, { replaceUnsaved = false }: SwitchOptions): void => {
    if (live.login && live.matchedCredentialId === null && !replaceUnsaved) {
      throw new ClaudeAccountError('live-login-unsaved', 'A Claude login that OpenChamber has not saved is active on this computer. Save it as an account first, or replace it explicitly.', { status: 409 });
    }
  };

  const savedLoginOf = (credentialId: string): StoredLogin => {
    const saved = store.readLogin(credentialId);
    if (!saved) throw missingLogin(credentialId);
    return saved;
  };

  const canSwitch = (targetCredentialId: string, options: SwitchOptions = {}): Promise<boolean> => serial(async () => {
    assertBeforeDeadline(options.deadline);
    savedLoginOf(targetCredentialId);
    const live = await readLive(store.readIndex());
    if (skips(live, options)) return false;
    assertReplaceable(live, options);
    return true;
  });

  const switchTo = async (targetCredentialId: string, options: SwitchOptions = {}): Promise<SwitchOutcome> => {
    const { deadline } = options;
    assertBeforeDeadline(deadline);
    return serial(async () => {
      assertBeforeDeadline(deadline);
      const index = store.readIndex();
      const target = savedLoginOf(targetCredentialId);

      const outcome: SwitchOutcome = { previousCredentialId: null, writtenFingerprint: null, skipped: false };
      await files.withRefreshLock(async () => {
        let live = await readLive(index);
        if (skips(live, options)) {
          outcome.skipped = true;
          return;
        }
        assertReplaceable(live, options);
        if (live.login && live.matchedCredentialId === null) {
          store.backupLogin({ claudeAiOauth: live.login.claudeAiOauth, oauthAccount: live.oauthAccount });
        }

        const previous = live.matchedCredentialId;
        outcome.previousCredentialId = previous;
        let liveIsNewerOrSame = false;
        if (previous) {
          live = await healIdentity(index, live, deadline);
          const stored = store.readLogin(previous);
          const liveExpiry = expiryOf(live.login?.claudeAiOauth);
          const storedExpiry = stored ? expiryOf(stored.claudeAiOauth) : -Infinity;
          if (!stored || liveExpiry > storedExpiry) saveLiveTo(previous, live);
          liveIsNewerOrSame = liveExpiry >= storedExpiry;
          if (previous === targetCredentialId && liveIsNewerOrSame) {
            store.setLive(targetCredentialId, live.fingerprint);
            return;
          }
        }

        const previousOauthAccount = live.oauthAccount;
        const targetOauthAccount = target.oauthAccount;
        const wroteOauthAccount = targetOauthAccount !== null;
        if (wroteOauthAccount) {
          await files.withConfigLock(() => files.writeOauthAccount(targetOauthAccount), { deadline });
        }
        const left = new Error('the client left before the login was written');
        const assertStillWanted = (): void => {
          if (options.cancelled?.aborted) throw left;
          assertBeforeDeadline(deadline);
        };
        try {
          await files.writeLiveLogin(target.claudeAiOauth, assertStillWanted);
        } catch (error) {
          if (wroteOauthAccount) {
            try {
              await files.withConfigLock(() => files.writeOauthAccount(previousOauthAccount));
            } catch { void 0; }
          }
          if (error !== left) throw error;
          outcome.skipped = true;
          return;
        }
        outcome.writtenFingerprint = fingerprintOf(target.claudeAiOauth);
        try {
          store.setLive(targetCredentialId, outcome.writtenFingerprint);
        } catch { void 0; }
      }, { deadline });
      return outcome;
    });
  };

  const syncLiveToStore = ({ waitMs, deadline }: { waitMs?: number | undefined; deadline?: number | undefined } = {}): Promise<SyncOutcome> => serial(async () => {
    assertBeforeDeadline(deadline);
    const index = store.readIndex();
    if (Object.keys(index.accounts).length === 0) {
      const live = await readLive(index);
      return { liveIdentity: live.identity, matchedCredentialId: null, synced: false, identityStale: false, unsavedLive: live.unsavedLive };
    }
    return files.withRefreshLock(async () => {
      let live = await readLive(index);
      let synced = false;
      const matchedId = live.matchedCredentialId;
      if (matchedId) {
        live = await healIdentity(index, live, deadline);
        const stored = store.readLogin(matchedId);
        if (!stored || expiryOf(live.login?.claudeAiOauth) > expiryOf(stored.claudeAiOauth)) {
          saveLiveTo(matchedId, live);
          synced = true;
        }
        store.setLive(matchedId, live.fingerprint);
      }
      return {
        liveIdentity: live.identity,
        matchedCredentialId: live.matchedCredentialId,
        synced,
        identityStale: live.identityStale,
        unsavedLive: live.unsavedLive,
      };
    }, waitMs === undefined ? { deadline } : { waitMs, deadline });
  });

  const duplicateOf = (index: AccountIndex, identity: AccountIdentity, credentialId: string | null) => {
    const matched = store.findMatch(index, identity);
    return matched && matched !== credentialId
      ? new ClaudeAccountError('duplicate-account', 'This Claude account is already saved on another row.', { status: 409, credentialId: matched })
      : null;
  };

  const findDuplicate = (login: StoredLogin, exceptCredentialId: string | null = null): string | null | undefined => {
    const identity = deriveIdentity(login.claudeAiOauth, login.oauthAccount);
    if (!identity) return null;
    return duplicateOf(store.readIndex(), identity, exceptCredentialId)?.credentialId ?? null;
  };

  const adoptLive = (credentialId: string) => serial(async () => {
    const index = store.readIndex();
    return files.withRefreshLock(async () => {
      const live = await readLive(index);
      if (!live.login) throw new ClaudeAccountError('no-live-login', 'No Claude login is active on this computer.', { status: 409 });
      if (!live.identity) throw new ClaudeAccountError('live-identity-unknown', 'The active Claude login does not say which account it belongs to. Sign in again with Claude Code.', { status: 409 });
      const duplicate = duplicateOf(index, live.identity, credentialId);
      if (duplicate) throw duplicate;
      const existing = index.accounts[credentialId];
      if (existing && !sameAccount(existing.identity, live.identity)) {
        throw new ClaudeAccountError('row-holds-other-login', 'This row already holds the login of another Claude account. Sign in again on it to replace that login.', { status: 409, credentialId });
      }
      saveLiveTo(credentialId, live);
      store.setLive(credentialId, live.fingerprint);
      return { identity: live.identity };
    });
  });

  const saveCaptured = (credentialId: string, login: StoredLogin) => serial(async () => {
    const identity = deriveIdentity(login.claudeAiOauth, login.oauthAccount);
    if (!identity) throw new ClaudeAccountError('login-identity-unknown', 'This Claude login does not say which account it belongs to.', { status: 409 });
    const duplicate = duplicateOf(store.readIndex(), identity, credentialId);
    if (duplicate) throw duplicate;
    store.saveAccount(credentialId, login);
    return { identity };
  });

  const forget = (credentialId: string) => serial(async () => { store.removeAccount(credentialId); });

  return { peekLive, peekLiveAccess, canSwitch, switchTo, syncLiveToStore, findDuplicate, adoptLive, saveCaptured, forget };
};

export type ClaudeSwapper = ReturnType<typeof createClaudeSwapper>;
