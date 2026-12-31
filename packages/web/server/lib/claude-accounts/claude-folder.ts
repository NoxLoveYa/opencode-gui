import path from 'node:path';

import { z } from 'zod';

import { bounded } from './account-switch.js';
import { ClaudeAccountError } from './errors.js';

const PROVIDER_ID = 'claude-agent';
const READ_TIMEOUT_MS = 3_000;
const CACHE_MS = 5_000;

const settingsSchema = z.object({ configDir: z.union([z.string(), z.array(z.string())]).nullish() }).optional().catch(undefined);
const entriesSchema = z.array(z.object({
  path: z.string().optional(),
  info: z.object({
    providers: z.object({
      [PROVIDER_ID]: z.object({
        settings: settingsSchema,
        models: z.record(z.string(), z.object({ settings: settingsSchema }).catch({})).optional().catch(undefined),
      }).optional().catch(undefined),
    }).optional().catch(undefined),
  }).optional().catch(undefined),
}));
const sessionSchema = z.object({ location: z.object({ directory: z.string() }) });

type Entry = z.output<typeof entriesSchema>[number];
type ConfigDir = string | string[] | null | undefined;

export interface ClaudeFolderClient {
  config: { get: (input: { location: { directory: string } }, options?: { signal?: AbortSignal }) => Promise<object> };
  session: { get: (input: { sessionID: string }, options?: { signal?: AbortSignal }) => Promise<object> };
}

export interface ClaudeFolderDependencies {
  getClient: () => ClaudeFolderClient;
  getDefaultDirectory: () => Promise<string | null | undefined> | string | null | undefined;
  switchedFolder: () => string;
  homeDir: string;
  platform: NodeJS.Platform;
  now: () => number;
}

export const createClaudeFolderCheck = ({ getClient, getDefaultDirectory, switchedFolder, homeDir, platform, now }: ClaudeFolderDependencies) => {
  const cache = new Map<string, { at: number; entries: Entry[] }>();
  const comparable = (folder: string): string => (platform === 'win32' ? path.resolve(folder).toLowerCase() : path.resolve(folder));

  const isOwn = (value: ConfigDir): boolean => [value ?? []].flat()
    .some((item) => comparable(item.startsWith('~/') ? path.join(homeDir, item.slice(2)) : item) !== comparable(switchedFolder()));

  const isProjectFile = (file: string | undefined, directory: string): boolean => {
    if (!file) return false;
    const parent = path.dirname(file);
    const folder = comparable(path.basename(parent) === '.opencode' ? path.dirname(parent) : parent);
    const at = comparable(directory);
    return folder !== comparable(homeDir) && (at === folder || at.startsWith(folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`));
  };

  const read = async (directory: string, signal: AbortSignal): Promise<Entry[]> => {
    const cached = cache.get(directory);
    if (cached && now() - cached.at < CACHE_MS) return cached.entries;
    const entries = entriesSchema.parse(await getClient().config.get({ location: { directory } }, { signal }));
    cache.set(directory, { at: now(), entries });
    return entries;
  };

  const providerDirOf = (entries: Entry[]): ConfigDir => entries
    .map((entry) => entry.info?.providers?.[PROVIDER_ID]?.settings?.configDir)
    .filter((value) => value !== undefined)
    .at(-1);
  const modelDirsOf = (entries: Entry[]): Map<string, ConfigDir> => new Map(entries.flatMap((entry) => (
    Object.entries(entry.info?.providers?.[PROVIDER_ID]?.models ?? {}).flatMap(([id, model]) => (
      model.settings?.configDir === undefined ? [] : [[id, model.settings.configDir] as const]
    ))
  )));

  const within = async <Result>(budgetMs: number | undefined, fallback: Result, work: (signal: AbortSignal) => Promise<Result>): Promise<Result> => {
    try {
      return await bounded(Math.min(budgetMs ?? READ_TIMEOUT_MS, READ_TIMEOUT_MS), async (signal) => work(signal));
    } catch {
      return fallback;
    }
  };

  const scope = (budgetMs?: number): Promise<'all' | 'some' | null> => within<'all' | 'some' | null>(budgetMs, null, async (signal) => {
    const directory = await getDefaultDirectory();
    if (!directory) return null;
    const entries = await read(directory, signal);
    const own = [
      providerDirOf(entries.filter((entry) => !isProjectFile(entry.path, directory))),
      providerDirOf(entries),
      ...modelDirsOf(entries).values(),
    ].map(isOwn);
    if (own.every(Boolean)) return 'all';
    return own.some(Boolean) ? 'some' : null;
  });

  const sessionUsesOwn = (sessionID: string, modelID: string, budgetMs?: number): Promise<boolean> => within(budgetMs, false, async (signal) => {
    const { location } = sessionSchema.parse(await getClient().session.get({ sessionID }, { signal }));
    const entries = await read(location.directory, signal);
    const models = modelDirsOf(entries);
    return isOwn(models.has(modelID) ? models.get(modelID) : providerDirOf(entries));
  });

  const usesOwnEverywhere = async (budgetMs?: number): Promise<boolean> => await scope(budgetMs) === 'all';

  const requireSharedFolder = async (budgetMs?: number): Promise<void> => {
    if (await usesOwnEverywhere(budgetMs)) {
      throw new ClaudeAccountError('own-folder', 'This provider uses its own Claude folder, set in the OpenCode settings. OpenChamber cannot switch its account.', { status: 409 });
    }
  };

  return { scope, sessionUsesOwn, usesOwnEverywhere, requireSharedFolder };
};
