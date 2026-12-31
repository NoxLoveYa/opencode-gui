import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { writeFileAtomic } from '../opencode/atomic-write.js';
import { ClaudeAccountError, hasErrorCode } from './errors.js';
import { claudeAiOauthSchema, fingerprintOf, objectSchema, type ClaudeAiOauth, type JsonRecord } from './login.js';

const REFRESH_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const BACKUPS_KEPT = 3;

const CREDENTIAL_ID = /^[A-Za-z0-9_-]{1,128}$/;
const credentialIdSchema = z.string().regex(CREDENTIAL_ID);
export const isValidCredentialId = (value: unknown): value is string => credentialIdSchema.safeParse(value).success;

const nullableString = z.string().nullable();
const nonEmptyString = z.string().min(1);
const identitySchema = z.object({
  email: nullableString,
  orgName: nullableString,
  orgId: nullableString,
  accountUuid: nonEmptyString,
  subscriptionType: nullableString,
});
const windowReadingSchema = z.object({ percent: z.number(), resetsAt: z.number().nullable() }).nullable();
const usageReadingSchema = z.object({ fiveHour: windowReadingSchema, weekly: windowReadingSchema, readAt: z.number() });

export type UsageReading = z.infer<typeof usageReadingSchema>;
export type AccountIdentity = z.infer<typeof identitySchema>;
const lenientUsage = z.record(z.string(), z.unknown()).catch({}).transform((entries) => Object.fromEntries(
  Object.entries(entries).flatMap(([credentialId, entry]) => {
    const reading = usageReadingSchema.safeParse(entry);
    return isValidCredentialId(credentialId) && reading.success ? [[credentialId, reading.data] as const] : [];
  }),
));
const indexSchema = z.object({
  version: z.literal(1),
  liveCredentialId: nullableString,
  liveFingerprint: nullableString.default(null),
  usage: z.unknown().transform((value) => lenientUsage.parse(value)),
  accounts: z.record(
    credentialIdSchema,
    z.object({
      identity: identitySchema,
      fingerprint: nullableString.default(null),
      savedAt: z.number(),
      refreshTokenExpiresAt: z.number().nullable(),
    }),
  ),
});
const loginSchema = z.object({
  claudeAiOauth: claudeAiOauthSchema,
  oauthAccount: objectSchema.nullable(),
});

const pendingSwitchSchema = z.object({
  target: credentialIdSchema,
  from: credentialIdSchema.nullable(),
  previousRow: z.string().nullable(),
  backup: z.string().regex(/^\d+-[a-z0-9]+\.json$/).nullable(),
  at: z.number(),
});
export type PendingSwitch = z.infer<typeof pendingSwitchSchema>;

export type AccountIndex = z.infer<typeof indexSchema>;
export type SavedAccount = AccountIndex['accounts'][string];
export interface StoredLogin {
  claudeAiOauth: ClaudeAiOauth;
  oauthAccount: JsonRecord | null;
}

const optionalText = nonEmptyString.optional().catch(undefined);
const oauthAccountFieldsSchema = z.object({
  accountUuid: optionalText,
  emailAddress: optionalText,
  organizationName: optionalText,
  organizationUuid: optionalText,
});
const subscriptionFieldsSchema = z.object({ subscriptionType: optionalText });

export const deriveIdentity = (claudeAiOauth: ClaudeAiOauth | null | undefined, oauthAccount: JsonRecord | null | undefined): AccountIdentity | null => {
  if (!oauthAccount) return null;
  const account = oauthAccountFieldsSchema.parse(oauthAccount);
  if (!account.accountUuid) return null;
  return {
    email: account.emailAddress ?? null,
    orgName: account.organizationName ?? null,
    orgId: account.organizationUuid ?? null,
    accountUuid: account.accountUuid,
    subscriptionType: subscriptionFieldsSchema.parse(claudeAiOauth ?? {}).subscriptionType ?? null,
  };
};

export const sameAccount = (left: AccountIdentity | null | undefined, right: AccountIdentity | null | undefined): boolean => Boolean(
  left && right && left.accountUuid === right.accountUuid && (left.orgId ?? '') === (right.orgId ?? ''),
);

const emptyIndex = (): AccountIndex => ({ version: 1, liveCredentialId: null, liveFingerprint: null, usage: {}, accounts: {} });

const unreadable = () => new ClaudeAccountError(
  'store-unreadable',
  'OpenChamber cannot read its saved Claude logins, so it will not change them. Check the files in its data folder.',
  { status: 409 },
);

const readJsonFile = <Schema extends z.ZodType>(file: string, schema: Schema): z.output<Schema> | null => {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (hasErrorCode(error) && error.code === 'ENOENT') return null;
    throw unreadable();
  }
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    if (!parsed.success) throw unreadable();
    return parsed.data;
  } catch {
    throw unreadable();
  }
};

export const createClaudeAccountStore = ({ dataDir, platform = process.platform, now = Date.now }: {
  dataDir: string;
  platform?: NodeJS.Platform;
  now?: () => number;
}) => {
  const indexPath = path.join(dataDir, 'claude-accounts.json');
  const accountsDir = path.join(dataDir, 'claude-accounts');
  const loginsDir = path.join(accountsDir, 'logins');
  const backupsDir = path.join(accountsDir, 'backups');
  const pendingDir = path.join(accountsDir, 'pending');
  const switchPath = path.join(accountsDir, 'switch.json');
  const idPath = (directory: string, id: string): string => {
    if (!isValidCredentialId(id)) throw new ClaudeAccountError('invalid-credential-id', 'Invalid account id.', { status: 400 });
    return path.join(directory, `${id}.json`);
  };

  const writePrivateJson = (file: string, value: AccountIndex | StoredLogin | PendingSwitch): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (platform !== 'win32' && !fs.existsSync(file)) fs.writeFileSync(file, '', { mode: 0o600 });
    writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
  };

  const readIndex = (): AccountIndex => readJsonFile(indexPath, indexSchema) ?? emptyIndex();

  const writeIndex = (index: AccountIndex): void => {
    readIndex();
    writePrivateJson(indexPath, index);
  };

  const readLogin = (credentialId: string): StoredLogin | null => readJsonFile(idPath(loginsDir, credentialId), loginSchema);

  const saveAccount = (credentialId: string, { claudeAiOauth, oauthAccount }: StoredLogin): SavedAccount => {
    const identity = deriveIdentity(claudeAiOauth, oauthAccount);
    if (!identity) throw new ClaudeAccountError('login-identity-unknown', 'This Claude login does not say which account it belongs to.', { status: 409 });
    const index = readIndex();
    readLogin(credentialId);
    writePrivateJson(idPath(loginsDir, credentialId), { claudeAiOauth, oauthAccount: oauthAccount ?? null });
    if (index.accounts[credentialId] && index.accounts[credentialId].identity.accountUuid !== identity.accountUuid) {
      delete index.usage[credentialId];
    }
    const savedAt = now();
    const refreshTokenExpiresAt = z.number().finite().safeParse(claudeAiOauth.refreshTokenExpiresAt).data ?? savedAt + REFRESH_TOKEN_LIFETIME_MS;
    const saved: SavedAccount = {
      identity,
      fingerprint: fingerprintOf(claudeAiOauth),
      savedAt,
      refreshTokenExpiresAt,
    };
    index.accounts[credentialId] = saved;
    writeIndex(index);
    return saved;
  };

  const setLive = (credentialId: string | null, fingerprint: string | null): void => {
    const index = readIndex();
    if (index.liveCredentialId === credentialId && index.liveFingerprint === fingerprint) return;
    index.liveCredentialId = credentialId;
    index.liveFingerprint = fingerprint;
    writeIndex(index);
  };

  const removeAccount = (credentialId: string): void => {
    const index = readIndex();
    fs.rmSync(idPath(loginsDir, credentialId), { force: true });
    delete index.accounts[credentialId];
    delete index.usage[credentialId];
    if (index.liveCredentialId === credentialId) {
      index.liveCredentialId = null;
      index.liveFingerprint = null;
    }
    writeIndex(index);
  };

  const findMatch = (index: AccountIndex, identity: AccountIdentity | null): string | null => (
    Object.entries(index.accounts).find(([, account]) => sameAccount(account.identity, identity))?.[0] ?? null
  );

  const findByFingerprint = (index: AccountIndex, fingerprint: string | null): string | null => {
    if (!fingerprint) return null;
    const stored = Object.entries(index.accounts).find(([, account]) => account.fingerprint === fingerprint)?.[0];
    if (stored) return stored;
    const { liveCredentialId } = index;
    return index.liveFingerprint === fingerprint && liveCredentialId !== null && liveCredentialId in index.accounts ? liveCredentialId : null;
  };

  const backupLogin = (login: StoredLogin): string => {
    fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });
    const name = `${String(now()).padStart(15, '0')}-${Math.random().toString(36).slice(2, 8)}.json`;
    writePrivateJson(path.join(backupsDir, name), login);
    const kept = fs.readdirSync(backupsDir).filter((entry) => entry.endsWith('.json')).sort();
    for (const stale of kept.slice(0, Math.max(0, kept.length - BACKUPS_KEPT))) fs.rmSync(path.join(backupsDir, stale), { force: true });
    return name;
  };

  const readBackup = (name: string): StoredLogin | null => readJsonFile(path.join(backupsDir, path.basename(name)), loginSchema);

  const readSwitch = (): PendingSwitch | null => {
    try {
      return readJsonFile(switchPath, pendingSwitchSchema);
    } catch {
      return null;
    }
  };
  const writeSwitch = (pending: PendingSwitch): void => writePrivateJson(switchPath, pending);
  const clearSwitch = (): void => fs.rmSync(switchPath, { force: true });

  const writePending = (loginId: string, captured: StoredLogin): void => writePrivateJson(idPath(pendingDir, loginId), {
    claudeAiOauth: captured.claudeAiOauth,
    oauthAccount: captured.oauthAccount ?? null,
  });
  const readPending = (loginId: string): StoredLogin | null => readJsonFile(idPath(pendingDir, loginId), loginSchema);
  const removePending = (loginId: string): void => fs.rmSync(idPath(pendingDir, loginId), { force: true });

  const sweepPending = (olderThanMs: number): void => {
    for (const entry of fs.existsSync(pendingDir) ? fs.readdirSync(pendingDir) : []) {
      const file = path.join(pendingDir, entry);
      if (now() - fs.statSync(file).mtimeMs > olderThanMs) fs.rmSync(file, { force: true });
    }
  };

  const sweepBackups = (olderThanMs: number): void => {
    for (const entry of fs.existsSync(backupsDir) ? fs.readdirSync(backupsDir) : []) {
      const file = path.join(backupsDir, entry);
      if (now() - fs.statSync(file).mtimeMs > olderThanMs) fs.rmSync(file, { force: true });
    }
  };

  const saveUsage = (credentialId: string, reading: UsageReading): void => {
    const index = readIndex();
    if (!(credentialId in index.accounts)) return;
    index.usage[credentialId] = reading;
    writeIndex(index);
  };

  return {
    saveUsage,
    sweepBackups,
    readIndex,
    readLogin,
    saveAccount,
    setLive,
    removeAccount,
    findMatch,
    findByFingerprint,
    backupLogin,
    readBackup,
    readSwitch,
    writeSwitch,
    clearSwitch,
    writePending,
    readPending,
    removePending,
    sweepPending,
  };
};

export type ClaudeAccountStore = ReturnType<typeof createClaudeAccountStore>;
