import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { z } from 'zod';

import { ENTERPRISE_MODE_ERROR } from '../enterprise-mode.js';
import { createAccountQueue, type AccountQueue } from '../shared/account-queue.js';
import { fetchClaudeUsageForToken } from '../quota/providers/claude/index.js';
import type { ProviderUsage } from '../quota/utils/contracts.js';
import { ACTIVATE_TIMEOUT_MS, createAccountSwitch, createOpenCodeDeadline, LIST_TIMEOUT_MS } from './account-switch.js';
import { createClaudeCli, STALE_AFTER_MS, type CapturedLogin, type LoginSession } from './claude-cli.js';
import { createClaudeFiles } from './claude-files.js';
import { ClaudeAccountError, hasErrorCode, redactSecrets, toClaudeAccountError } from './errors.js';
import { createExhaustionRegistry } from './exhaustion.js';
import { createClaudeAccountStore, isValidCredentialId, type AccountIdentity, type StoredLogin, type UsageReading } from './store.js';
import { createClaudeSwapper, type SwitchOutcome, type SwitchOptions } from './swap.js';
import { createUsageGuard, normalizeGuardSettings, type GuardEvent, type GuardSettings, type GuardSettingsSource, type UsageFetchResult } from './usage-guard.js';
import { createUsageScheduler, type UsageEventHub, type UsageSchedulerOptions } from './usage-scheduler.js';

const CLAUDE_INTEGRATION_ID = 'claude-agent';
const CLAUDE_LOGIN_METHOD_ID = 'claude-login';

const ROW_CACHE_MS = 3_000;
const EXPIRY_WARNING_MS = 7 * 24 * 60 * 60 * 1000;
const FINISHED_LOGIN_TTL_MS = 10 * 60_000;
const SYNC_WAIT_MS = 1_500;
const MAX_LABEL_LENGTH = 100;
const finiteNumber = z.number().finite();
const SETTINGS_CACHE_MS = 5 * 60_000;
const BACKUP_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const usageFailureOf = (result: Exclude<Awaited<ReturnType<typeof fetchClaudeUsageForToken>>, { ok: true }>): UsageFetchResult => (
  result.errorKind === 'rate-limited'
    ? { ok: false, errorKind: result.errorKind, retryAfterMs: result.retryAfterMs }
    : { ok: false, errorKind: result.errorKind }
);

const RETRYABLE_CODES = new Set(['row-create-failed', 'row-not-created', 'opencode-unreachable']);

export interface OpenCodeCredentialEntry {
  id: string;
  label: string;
  integrationID: string;
  active?: boolean;
}

export interface ClaudeOpenCodeClient {
  credential: {
    list: (options?: { signal?: AbortSignal }) => Promise<OpenCodeCredentialEntry[]>;
    activate: (input: { credentialID: string }, options?: { signal?: AbortSignal }) => Promise<void>;
    remove: (input: { credentialID: string }, options?: { signal?: AbortSignal }) => Promise<void>;
  };
  integration: {
    connect: {
      external: (input: { integrationID: string; methodID: string; label: string }, options?: { signal?: AbortSignal }) => Promise<void>;
    };
  };
}

interface ClaudeRow {
  id: string;
  label: string;
  active: boolean;
}

export interface ClaudeAccountsWarning {
  code: string;
  credentialId?: string;
  liveCredentialId?: string;
  refreshTokenExpiresAt?: number;
}

export interface ClaudeAccountsState {
  available: boolean;
  reason?: string;
  accounts: Record<string, {
    identity: AccountIdentity;
    savedAt: number;
    refreshTokenExpiresAt: number | null;
    usage: UsageReading | null;
  }>;
  liveCredentialId: string | null;
  liveIdentity: AccountIdentity | null;
  activeCredentialId: string | null;
  unsavedLive: boolean;
  usageGuard: GuardSettings & { allOver: boolean; unprotected: 'unreadable' | 'unsaved' | null };
  warnings: ClaudeAccountsWarning[];
  canAdd: boolean;
}

type LoginCapture = StoredLogin & { status?: CapturedLogin['status'] };

interface LoginRecord {
  id: string;
  credentialId: string | null;
  label: string | null;
  session: LoginSession;
  finalState: 'done' | 'failed' | 'cancelled' | null;
  error: { code: string; message: string; label?: string } | null;
  retryable: boolean;
  finishedAt: number | null;
  resultCredentialId: string | null;
}

export interface ClaudeAccountsDependencies {
  dataDir: string;
  isManagedOpenCode: () => boolean;
  getLaunchEnv: () => NodeJS.ProcessEnv | null | undefined;
  getOpenCodeClient: (directory?: string | null) => ClaudeOpenCodeClient;
  getDefaultDirectory: () => Promise<string | null | undefined> | string | null | undefined;
  isEnterpriseMode: () => boolean;
  homeDir?: string;
  platform?: NodeJS.Platform;
  now?: () => number;
  logger?: Pick<Console, 'warn'> & { info?: (message: string) => void };
  createFiles?: typeof createClaudeFiles;
  cli?: ReturnType<typeof createClaudeCli>;
  readSettings?: () => Promise<GuardSettingsSource | null>;
  broadcastUiEvent?: (event: { type: 'openchamber:claude-usage-guard'; properties: GuardEvent }) => void;
  fetchSavedUsage?: typeof fetchClaudeUsageForToken;
  timers?: Pick<UsageSchedulerOptions, 'setTimer' | 'clearTimer' | 'intervalMs'>;
  accountQueue?: AccountQueue;
  openCodeTimeoutMs?: number;
}

export const createClaudeAccountsRuntime = ({
  dataDir,
  isManagedOpenCode,
  getLaunchEnv,
  getOpenCodeClient,
  getDefaultDirectory,
  isEnterpriseMode,
  homeDir = os.homedir(),
  platform = process.platform,
  now = Date.now,
  logger = console,
  createFiles = createClaudeFiles,
  cli = createClaudeCli({ dataDir, now }),
  readSettings = async () => null,
  broadcastUiEvent = () => {},
  fetchSavedUsage = fetchClaudeUsageForToken,
  timers = {},
  accountQueue = createAccountQueue(),
  openCodeTimeoutMs,
}: ClaudeAccountsDependencies) => {
  const store = createClaudeAccountStore({ dataDir, platform, now });

  const liveLocation = () => {
    const configured = (getLaunchEnv()?.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? '').trim();
    if (configured) {
      const configDir = path.resolve(configured);
      return { configDir, globalConfigPath: path.join(configDir, '.claude.json') };
    }
    return { configDir: path.join(homeDir, '.claude'), globalConfigPath: path.join(homeDir, '.claude.json') };
  };

  let services: { configDir: string; globalConfigPath: string; swapper: ReturnType<typeof createClaudeSwapper> } | null = null;
  const getServices = () => {
    const { configDir, globalConfigPath } = liveLocation();
    if (services?.configDir !== configDir || services?.globalConfigPath !== globalConfigPath) {
      const files = createFiles({ configDir, globalConfigPath, platform, now });
      services = { configDir, globalConfigPath, swapper: createClaudeSwapper({ files, store, now }) };
    }
    return services.swapper;
  };

  const unavailableReason = (): 'unsupported-platform' | 'external-opencode' | null => {
    if (platform === 'darwin') return 'unsupported-platform';
    return isManagedOpenCode() ? null : 'external-opencode';
  };

  const requireAvailable = () => {
    const reason = unavailableReason();
    if (reason === 'unsupported-platform') {
      throw new ClaudeAccountError('unavailable', 'Switching Claude accounts is not supported on macOS yet.', { status: 409 });
    }
    if (reason) {
      throw new ClaudeAccountError('unavailable', 'OpenChamber is connected to an OpenCode server it did not start, so it cannot change that server\'s Claude login.', { status: 409 });
    }
  };

  const refuseInEnterpriseMode = () => {
    if (isEnterpriseMode()) throw new ClaudeAccountError('enterprise_mode', ENTERPRISE_MODE_ERROR, { status: 403 });
  };

  const bounded = createOpenCodeDeadline(openCodeTimeoutMs);

  let rowCache: { at: number; rows: ClaudeRow[] } | null = null;
  const readRows = async ({ fresh = false, budgetMs = LIST_TIMEOUT_MS }: { fresh?: boolean; budgetMs?: number | undefined } = {}): Promise<ClaudeRow[]> => {
    if (!fresh && rowCache && now() - rowCache.at < ROW_CACHE_MS) return rowCache.rows;
    let entries: OpenCodeCredentialEntry[];
    try {
      entries = await bounded(Math.min(budgetMs, LIST_TIMEOUT_MS), (signal) => getOpenCodeClient().credential.list({ signal }));
    } catch {
      throw new ClaudeAccountError('opencode-unreachable', 'OpenChamber could not read the accounts from OpenCode.', { status: 503 });
    }
    const rows = entries
      .filter((entry) => entry.integrationID === CLAUDE_INTEGRATION_ID)
      .map((entry) => ({ id: entry.id, label: entry.label, active: entry.active === true }));
    rowCache = { at: now(), rows };
    return rows;
  };
  const forgetRows = () => { rowCache = null; };

  const hasSavedLogin = (credentialId: string): boolean => {
    try {
      return isValidCredentialId(credentialId) && store.readLogin(credentialId) !== null;
    } catch {
      return false;
    }
  };

  const isClaudeRow = async (credentialId: string): Promise<boolean> => {
    if (unavailableReason() || !isValidCredentialId(credentialId)) return false;
    try {
      return (await readRows()).some((row) => row.id === credentialId);
    } catch {
      return hasSavedLogin(credentialId);
    }
  };

  const requireRow = async (credentialId: string): Promise<void> => {
    if (!isValidCredentialId(credentialId) || !(await readRows({ fresh: true })).some((row) => row.id === credentialId)) {
      throw new ClaudeAccountError('unknown-row', 'This account does not exist in OpenCode.', { status: 404 });
    }
  };

  const describeUnavailable = (reason: string): ClaudeAccountsState => ({
    available: false,
    reason,
    accounts: {},
    liveCredentialId: null,
    liveIdentity: null,
    activeCredentialId: null,
    unsavedLive: false,
    usageGuard: { ...normalizeGuardSettings(null), allOver: false, unprotected: null },
    warnings: [],
    canAdd: false,
  });

  const deadlineIn = (budgetMs: number | undefined): number | undefined => (budgetMs === undefined ? undefined : now() + budgetMs);

  const syncLiveNow = async ({ budgetMs }: { budgetMs?: number | undefined } = {}) => {
    if (unavailableReason()) return null;
    try {
      return await getServices().syncLiveToStore({ waitMs: SYNC_WAIT_MS, deadline: deadlineIn(budgetMs) });
    } catch (error) {
      logger.warn(`[claude-accounts] could not sync the live login: ${toClaudeAccountError(error instanceof Error ? error : String(error)).message}`);
      return null;
    }
  };

  const getState = async (): Promise<ClaudeAccountsState> => {
    const reason = unavailableReason();
    if (reason) return describeUnavailable(reason);
    const swapper = getServices();
    let live: { liveIdentity: AccountIdentity | null; matchedCredentialId: string | null; unsavedLive: boolean; identityStale: boolean };
    try {
      try {
        live = await swapper.syncLiveToStore({ waitMs: SYNC_WAIT_MS });
      } catch (error) {
        if (hasErrorCode(error) && error.code === 'store-unreadable') throw error;
        live = await swapper.peekLive();
      }
    } catch (error) {
      const failure = toClaudeAccountError(error instanceof Error ? error : String(error));
      logger.warn(`[claude-accounts] state unavailable: ${failure.message}`);
      return describeUnavailable(failure.code === 'store-unreadable' ? 'store-unreadable' : 'internal');
    }

    const index = store.readIndex();
    const liveIdentity = live.liveIdentity ?? null;
    const matchedCredentialId = live.matchedCredentialId ?? null;
    const warnings: ClaudeAccountsWarning[] = [];
    const unsavedLive = live.unsavedLive === true;
    if (unsavedLive) warnings.push({ code: 'live-unknown' });
    if (live.identityStale) warnings.push({ code: 'oauth-account-not-updated' });
    const rows = await readRows({ fresh: true }).catch(() => null);
    const activeRow = rows?.find((row) => row.active);
    const pending = store.readSwitch();
    if (pending) {
      if (rows) void settleSwitch();
      else warnings.push({ code: 'switch-unconfirmed', credentialId: pending.target });
    }
    if (activeRow && matchedCredentialId && activeRow.id !== matchedCredentialId && index.accounts[activeRow.id]) {
      warnings.push({ code: 'active-mismatch', credentialId: activeRow.id, liveCredentialId: matchedCredentialId });
    }
    for (const [credentialId, account] of Object.entries(index.accounts)) {
      if (account.refreshTokenExpiresAt !== null && account.refreshTokenExpiresAt - now() <= EXPIRY_WARNING_MS) {
        warnings.push({ code: 'refresh-expiring', credentialId, refreshTokenExpiresAt: account.refreshTokenExpiresAt });
      }
    }

    const guardSettings = normalizeGuardSettings(await readGuardSettings().catch(() => null));
    const guardView = usageGuard.getView();
    const accounts = Object.fromEntries(Object.entries(index.accounts).map(([credentialId, { identity, savedAt, refreshTokenExpiresAt }]) => (
      [credentialId, { identity, savedAt, refreshTokenExpiresAt, usage: guardView.usage[credentialId] ?? null }]
    )));

    return {
      available: true,
      accounts,
      liveCredentialId: matchedCredentialId,
      liveIdentity,
      activeCredentialId: activeRow?.id ?? null,
      unsavedLive,
      usageGuard: {
        ...guardSettings,
        allOver: guardSettings.enabled && guardView.allOver,
        unprotected: guardSettings.enabled ? guardView.unprotected : null,
      },
      warnings,
      canAdd: !isEnterpriseMode(),
    };
  };

  const rawSwitch = async (
    credentialId: string,
    { budgetMs, replaceUnsaved, onlyIfLiveFingerprint, onlyIfLiveCredentialId, cancelled }: Omit<SwitchOptions, 'deadline'> & { budgetMs?: number | undefined } = {},
  ): Promise<SwitchOutcome> => {
    requireAvailable();
    const options: SwitchOptions = { deadline: deadlineIn(budgetMs), onlyIfLiveFingerprint, onlyIfLiveCredentialId, cancelled };
    if (replaceUnsaved !== undefined) options.replaceUnsaved = replaceUnsaved;
    return getServices().switchTo(credentialId, options);
  };

  const describeFailure = (error: Error | string): string => redactSecrets(error instanceof Error ? error.message : error);

  const activateRow = async (credentialId: string): Promise<void> => {
    try {
      await bounded(ACTIVATE_TIMEOUT_MS, (signal) => getOpenCodeClient().credential.activate({ credentialID: credentialId }, { signal }));
    } finally {
      forgetRows();
    }
  };

  const { activeRowId, changeAccount, journaledSwap, settlePending, settleSwitch } = createAccountSwitch({
    store,
    getServices,
    accountQueue,
    readRows,
    activate: activateRow,
    hasSavedLogin,
    unavailable: () => unavailableReason() !== null,
    requireAvailable,
    now,
    logger,
  });

  const syncLive = async (options: { budgetMs?: number | undefined } = {}) => {
    await settleSwitch();
    return syncLiveNow(options);
  };

  const switchForUser = async (credentialId: string, { cancelled }: { cancelled?: AbortSignal } = {}): Promise<void> => {
    if (cancelled?.aborted) return;
    await accountQueue(async () => {
      const { skipped } = await changeAccount(credentialId, { cancelled });
      if (!skipped) await usageGuard.noteManualSwitch(credentialId);
    });
  };

  const replaceLive = async (credentialId: string, { cancelled }: { cancelled?: AbortSignal } = {}): Promise<{ activated: boolean }> => {
    requireAvailable();
    await requireRow(credentialId);
    if (cancelled?.aborted) return { activated: false };
    return accountQueue(async () => {
      const { skipped } = await changeAccount(credentialId, { replaceUnsaved: true, cancelled });
      if (!skipped) await usageGuard.noteManualSwitch(credentialId);
      return { activated: !skipped };
    });
  };

  const switchInQueue = async (credentialId: string, { cancelled }: { cancelled?: AbortSignal } = {}): Promise<boolean> => {
    if (unavailableReason() || !isValidCredentialId(credentialId)) return false;
    if (!hasSavedLogin(credentialId) && !(await readRows({ fresh: true })).some((row) => row.id === credentialId)) return false;
    const { skipped } = await changeAccount(credentialId, { cancelled });
    if (!skipped) await usageGuard.noteManualSwitch(credentialId);
    return true;
  };
  const forgetAccount = async (credentialId: string): Promise<void> => {
    requireAvailable();
    await getServices().forget(credentialId);
    usageGuard.forget(credentialId);
    exhaustion.forget(credentialId);
  };

  const adopt = async (credentialId: string): Promise<void> => {
    refuseInEnterpriseMode();
    requireAvailable();
    await requireRow(credentialId);
    await getServices().adoptLive(credentialId);
    usageScheduler.kick();
  };

  const labelOfRow = async (credentialId: string): Promise<string | null> => (await readRows({ fresh: true }).catch(() => [])).find((row) => row.id === credentialId)?.label ?? null;

  const createRow = async (label: string): Promise<{ row: ClaudeRow; previousActive: string | null; madeActive: boolean }> => {
    const before = await readRows({ fresh: true });
    const known = new Set(before.map((row) => row.id));
    const previousActive = before.find((row) => row.active)?.id ?? null;
    try {
      const client = getOpenCodeClient(await getDefaultDirectory());
      await bounded(ACTIVATE_TIMEOUT_MS, (signal) => client.integration.connect.external({ integrationID: CLAUDE_INTEGRATION_ID, methodID: CLAUDE_LOGIN_METHOD_ID, label }, { signal }));
    } catch {
      throw new ClaudeAccountError('row-create-failed', 'OpenCode could not create the account. Try again.', { status: 502 });
    }
    const after = await readRows({ fresh: true });
    const created = after.filter((row) => !known.has(row.id));
    if (created.length !== 1) {
      throw new ClaudeAccountError('row-not-created', 'OpenCode did not report the new account. Check the accounts list and try again.', { status: 502 });
    }
    const [row] = created;
    if (!row) throw new ClaudeAccountError('row-not-created', 'OpenCode did not report the new account. Check the accounts list and try again.', { status: 502 });
    return { row, previousActive, madeActive: row.active };
  };

  const restoreActiveRow = async (previousActive: string | null): Promise<boolean> => {
    if (!previousActive) return true;
    try {
      await activateRow(previousActive);
      return true;
    } catch (error) {
      logger.warn(`[claude-accounts] could not re-activate the previous account: ${describeFailure(error instanceof Error ? error : String(error))}`);
      return false;
    }
  };
  const removeRow = async (credentialId: string): Promise<void> => {
    try {
      await bounded(LIST_TIMEOUT_MS, (signal) => getOpenCodeClient().credential.remove({ credentialID: credentialId }, { signal }));
    } catch (error) {
      logger.warn(`[claude-accounts] could not remove the account row again: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
    }
    forgetRows();
  };

  const duplicateFailure = async (duplicateId: string): Promise<ClaudeAccountError> => {
    const label = await labelOfRow(duplicateId);
    return new ClaudeAccountError('duplicate-account', `Same account as ${label ?? 'another row'}.`, { status: 409, credentialId: duplicateId });
  };

  const addAccountRow = (label: string, save: (credentialId: string) => Promise<{ identity: AccountIdentity }>): Promise<string> => accountQueue(async () => {
    await settlePending();
    const { row, previousActive, madeActive } = await createRow(label);
    try {
      await save(row.id);
    } catch (error) {
      await removeRow(row.id);
      if (madeActive) await restoreActiveRow(previousActive);
      throw error;
    }
    if (madeActive) {
      const { matchedCredentialId: from } = await getServices().peekLive();
      store.writeSwitch({ target: row.id, from, previousRow: previousActive, backup: null, at: now() });
      if (await restoreActiveRow(previousActive)) store.clearSwitch();
      else await settlePending();
    }
    return row.id;
  });
  const saveLiveAsNewAccount = async ({ label }: { label?: string | undefined } = {}): Promise<{ credentialId: string }> => {
    refuseInEnterpriseMode();
    requireAvailable();
    const swapper = getServices();
    const live = await swapper.peekLive();
    if (!live.hasLiveLogin) throw new ClaudeAccountError('no-live-login', 'No Claude login is active on this computer.', { status: 409 });
    if (!live.liveIdentity) throw new ClaudeAccountError('live-identity-unknown', 'The active Claude login does not say which account it belongs to. Sign in again with Claude Code.', { status: 409 });
    if (live.matchedCredentialId) throw await duplicateFailure(live.matchedCredentialId);
    const name = (label?.trim() || live.liveIdentity.email || 'Claude account').slice(0, MAX_LABEL_LENGTH);
    const credentialId = await addAccountRow(name, (id) => swapper.adoptLive(id));
    usageScheduler.kick();
    return { credentialId };
  };

  const logins = new Map<string, LoginRecord>();
  let startingLogin = false;

  const pruneLogins = () => {
    for (const [id, record] of logins) {
      if (record.finishedAt !== null && now() - record.finishedAt > FINISHED_LOGIN_TTL_MS) {
        logins.delete(id);
        store.removePending(id);
      }
    }
  };

  const isRunning = (record: LoginRecord): boolean => record.finalState === null
    && !['failed', 'cancelled'].includes(record.session.snapshot().state);

  const finish = (record: LoginRecord, finalState: 'done' | 'failed' | 'cancelled', error: LoginRecord['error'] = null): void => {
    record.finalState = finalState;
    record.error = error;
    record.finishedAt = now();
  };

  const makeLiveWhenFree = async (credentialId: string, { isNew }: { isNew: boolean }): Promise<void> => {
    try {
      await accountQueue(async () => {
        const active = (await readRows({ fresh: true })).find((row) => row.active);
        if (isNew) {
          if (active && active.id !== credentialId && hasSavedLogin(active.id)) return;
          await changeAccount(credentialId, { expectLiveCredentialId: null, activate: active?.id !== credentialId });
        } else if (active?.id === credentialId) {
          await changeAccount(credentialId, { expectLiveCredentialId: [null, credentialId], activate: false });
        }
      });
    } catch (error) {
      logger.warn(`[claude-accounts] a new sign-in was saved but not made live: ${toClaudeAccountError(error instanceof Error ? error : String(error)).code}`);
    }
  };
  const completeLogin = async (record: LoginRecord, captured: LoginCapture): Promise<string> => {
    const swapper = getServices();
    const duplicateId = swapper.findDuplicate(captured, record.credentialId);
    if (duplicateId) throw await duplicateFailure(duplicateId);

    if (record.credentialId) {
      await swapper.saveCaptured(record.credentialId, captured);
      if (!(record.credentialId in store.readIndex().usage)) usageGuard.forget(record.credentialId);
      await makeLiveWhenFree(record.credentialId, { isNew: false });
      return record.credentialId;
    }
    const oauthEmail = z.string().safeParse(captured.oauthAccount?.emailAddress).data;
    const label = (record.label || captured.status?.identity.email || oauthEmail || 'Claude account').slice(0, MAX_LABEL_LENGTH);
    const credentialId = await addAccountRow(label, (id) => swapper.saveCaptured(id, captured));
    await makeLiveWhenFree(credentialId, { isNew: true });
    return credentialId;
  };

  const runCompletion = async (record: LoginRecord, captured: LoginCapture): Promise<void> => {
    try {
      record.resultCredentialId = await completeLogin(record, captured);
      store.removePending(record.id);
      finish(record, 'done');
      usageScheduler.kick();
    } catch (error) {
      const failure = toClaudeAccountError(error instanceof Error ? error : String(error));
      record.retryable = RETRYABLE_CODES.has(failure.code);
      if (!record.retryable) store.removePending(record.id);
      const label = failure.credentialId ? await labelOfRow(failure.credentialId) : null;
      const details: NonNullable<LoginRecord['error']> = { code: failure.code, message: failure.message };
      if (label) details.label = label;
      finish(record, 'failed', details);
    } finally {
      forgetRows();
    }
  };

  const trackLogin = (record: LoginRecord): void => {
    record.session.result.then(
      async (captured) => {
        try {
          store.writePending(record.id, captured);
        } catch (error) {
          logger.warn(`[claude-accounts] could not keep the captured login for a retry: ${toClaudeAccountError(error instanceof Error ? error : String(error)).message}`);
        }
        await runCompletion(record, captured);
      },
      (error) => {
        const failure = toClaudeAccountError(error instanceof Error ? error : String(error));
        finish(record, failure.code === 'login-cancelled' ? 'cancelled' : 'failed', { code: failure.code, message: failure.message });
      },
    );
  };

  const startLogin = async ({ credentialId, label, email }: { credentialId?: string | undefined; label?: string | undefined; email?: string | undefined } = {}): Promise<{ loginId: string }> => {
    refuseInEnterpriseMode();
    requireAvailable();
    pruneLogins();
    if (startingLogin || [...logins.values()].some(isRunning)) {
      throw new ClaudeAccountError('login-in-progress', 'Another Claude sign-in is still running.', { status: 409 });
    }
    startingLogin = true;
    try {
      if (email !== undefined && !EMAIL_PATTERN.test(email)) {
        throw new ClaudeAccountError('invalid-email', 'That is not a valid email address.', { status: 400 });
      }
      if (credentialId !== undefined) await requireRow(credentialId);
      store.readIndex();

      const session = cli.startLogin({ email });
      const record: LoginRecord = {
        id: randomUUID(),
        credentialId: credentialId ?? null,
        label: label?.trim() || null,
        session,
        finalState: null,
        error: null,
        retryable: false,
        finishedAt: null,
        resultCredentialId: null,
      };
      logins.set(record.id, record);
      trackLogin(record);
      return { loginId: record.id };
    } finally {
      startingLogin = false;
    }
  };

  const findLogin = (loginId: string): LoginRecord => {
    pruneLogins();
    const record = logins.get(loginId);
    if (!record) throw new ClaudeAccountError('login-not-found', 'This sign-in no longer exists.', { status: 404 });
    return record;
  };

  const getLogin = (loginId: string) => {
    const record = findLogin(loginId);
    if (record.finalState) {
      return {
        state: record.finalState,
        url: null,
        error: record.error,
        credentialId: record.resultCredentialId ?? record.credentialId,
        retryable: record.retryable,
      };
    }
    const snapshot = record.session.snapshot();
    return {
      state: snapshot.state === 'captured' ? 'verifying' : snapshot.state,
      url: snapshot.url,
      error: null,
      credentialId: record.credentialId,
      retryable: false,
    };
  };

  const submitCode = (loginId: string, code: string): void => {
    const record = findLogin(loginId);
    if (record.finalState || !record.session.submitCode(code)) {
      throw new ClaudeAccountError('login-not-waiting', 'The sign-in is not waiting for a code.', { status: 409 });
    }
  };

  const cancelLogin = (loginId: string): void => {
    const record = findLogin(loginId);
    if (!record.finalState) record.session.cancel();
  };

  const retryLogin = (loginId: string): void => {
    refuseInEnterpriseMode();
    requireAvailable();
    const record = findLogin(loginId);
    const captured: StoredLogin | null = record.finalState === 'failed' && record.retryable ? store.readPending(record.id) : null;
    if (!captured) throw new ClaudeAccountError('login-not-retryable', 'This sign-in cannot be retried. Start it again.', { status: 409 });
    record.finalState = null;
    record.error = null;
    record.retryable = false;
    record.finishedAt = null;
    void runCompletion(record, captured);
  };

  const sweepStale = () => {
    try {
      cli.sweepStale();
      store.sweepPending(STALE_AFTER_MS);
      store.sweepBackups(BACKUP_LIFETIME_MS);
    } catch (error) {
      logger.warn(`[claude-accounts] could not sweep leftovers: ${toClaudeAccountError(error instanceof Error ? error : String(error)).message}`);
    }
  };

  const exhaustion = createExhaustionRegistry({ now });

  let settingsCache: { at: number; value: GuardSettingsSource | null } | null = null;
  const readGuardSettings = async (): Promise<GuardSettingsSource | null> => {
    if (settingsCache && now() - settingsCache.at < SETTINGS_CACHE_MS) return settingsCache.value;
    const value = await readSettings();
    settingsCache = { value, at: now() };
    return value;
  };

  type WindowReading = NonNullable<UsageReading['fiveHour']>;
  const readingOf = (window: ProviderUsage['windows'][string] | undefined): WindowReading | null => (
    window && finiteNumber.safeParse(window.usedPercent).success
      ? { percent: finiteNumber.parse(window.usedPercent), resetsAt: finiteNumber.safeParse(window.resetAt).data ?? null }
      : null
  );
  const weeklyReadingOf = (usage: ProviderUsage): WindowReading | null => {
    const windows = [usage.windows['7d'], ...Object.values(usage.models ?? {}).map((model) => model?.windows?.['7d'])];
    return windows.map(readingOf).reduce<WindowReading | null>((fullest, reading) => (reading && (!fullest || reading.percent > fullest.percent) ? reading : fullest), null);
  };
  const readingsOf = ({ usage, readAt }: { usage: ProviderUsage; readAt: number }): UsageFetchResult => ({ ok: true, readAt, fiveHour: readingOf(usage.windows['5h']), weekly: weeklyReadingOf(usage) });

  const fetchUsageOf = async (credentialId: string, { live, maxAgeMs, ignorePause }: { live: boolean; maxAgeMs: number; ignorePause: boolean }): Promise<UsageFetchResult> => {
    if (live) {
      const swapper = getServices();
      const before = await swapper.peekLiveAccess();
      if (before.matchedCredentialId !== credentialId || !before.access) return { ok: false, errorKind: 'moved' };
      const result = await fetchSavedUsage(before.access, { now, maxAgeMs, ignorePause });
      if (!result.ok) return usageFailureOf(result);
      const after = await swapper.peekLive();
      return after.matchedCredentialId === credentialId ? readingsOf(result) : { ok: false, errorKind: 'moved' };
    }
    let saved: StoredLogin | null;
    try {
      saved = store.readLogin(credentialId);
    } catch {
      return { ok: false, errorKind: 'unreadable' };
    }
    if (!saved) return { ok: false, errorKind: 'not-saved' };
    const { accessToken } = saved.claudeAiOauth;
    const result = await fetchSavedUsage({ accessToken, expiresAt: finiteNumber.safeParse(saved.claudeAiOauth.expiresAt).data }, { now, maxAgeMs });
    return result.ok ? readingsOf(result) : usageFailureOf(result);
  };


  const usageGuard = createUsageGuard({
    now,
    getSettings: readGuardSettings,
    isAvailable: () => unavailableReason() === null,
    listAccounts: async () => (await readRows({ fresh: true }))
      .filter((row) => hasSavedLogin(row.id))
      .map(({ id, label }) => ({ id, label })),
    peekLive: async () => {
      const live = await getServices().peekLive();
      return { credentialId: live.matchedCredentialId, unsaved: live.unsavedLive };
    },
    fetchUsage: fetchUsageOf,
    switchTo: (credentialId, { expectLiveCredentialId }) => accountQueue(() => changeAccount(credentialId, { expectLiveCredentialId })),
    announce: (event) => broadcastUiEvent({ type: 'openchamber:claude-usage-guard', properties: event }),
    loadReadings: () => {
      try {
        return store.readIndex().usage;
      } catch {
        return {};
      }
    },
    saveReading: (credentialId, reading) => store.saveUsage(credentialId, reading),
    exhaustion,
    logger,
  });
  const tick = () => {
    void settleSwitch();
    return usageGuard.tick();
  };
  const usageScheduler = createUsageScheduler({ tick, now, logger, ...timers });

  const failover = {
    isAvailable: () => unavailableReason() === null,
    hasSavedLogin,
    accountQueue,
    switchInQueue,
    syncLiveToStore: async (options: { budgetMs?: number | undefined } = {}) => {
      await settlePending(options);
      return syncLiveNow(options);
    },
    switchTo: async (credentialId: string, { budgetMs }: { budgetMs?: number | undefined } = {}): Promise<SwitchOutcome> => {
      requireAvailable();
      const deadline = deadlineIn(budgetMs);
      return journaledSwap(credentialId, await activeRowId(budgetMs), { deadline });
    },
    confirm: (credentialId: string): void => {
      if (store.readSwitch()?.target === credentialId) store.clearSwitch();
    },
    settle: async (): Promise<void> => {
      await settlePending();
    },
    isExhausted: exhaustion.isExhausted,
    markExhausted: exhaustion.markExhausted,
    recentSwitchAt: exhaustion.recentSwitchAt,
  };
  return {
    getState,
    syncLive,
    isClaudeRow,
    switchTo: (credentialId: string, options?: Parameters<typeof rawSwitch>[1]) => accountQueue(() => rawSwitch(credentialId, options)),
    switchForUser,
    settleSwitch,
    replaceLive,
    forgetAccount,
    adopt,
    saveLiveAsNewAccount,
    startLogin,
    getLogin,
    submitCode,
    cancelLogin,
    retryLogin,
    sweepStale,
    stopLogins: () => cli.stopAll(),
    watchSessions: (globalEventHub: UsageEventHub) => usageScheduler.subscribe(globalEventHub),
    stopUsageGuard: () => usageScheduler.stop(),
    invalidateSettings: () => {
      settingsCache = null;
      usageScheduler.kick();
    },
    usageGuard,
    usageScheduler,
    failover,
  };
};

export type ClaudeAccountsRuntime = ReturnType<typeof createClaudeAccountsRuntime>;
