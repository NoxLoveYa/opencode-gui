import type { promises as FsPromises } from 'node:fs';
import type Path from 'node:path';
import type { JsonValue } from '../../server/lib/shared/json-values.js';
import type { RelayLegacySettings } from '../../server/lib/relay/key-store.js';
import { writeFileDurable, type DurableFsPromises } from '../../server/lib/shared/durable-write.js';

export interface SettingsAccessorsDependencies {
  fsPromises: Pick<typeof FsPromises, 'readFile' | 'chmod'> & DurableFsPromises;
  path: Pick<typeof Path, 'join' | 'dirname'>;
  dataDir: string;
  settingsFileName: string;
}

function hasSettingsErrorCode(value: unknown): value is { code?: unknown } {
  return Boolean(value) && typeof value === 'object';
}

function isSettingsObject(value: unknown): value is object {
  return Boolean(value) && typeof value === 'object';
}

export const createSettingsAccessors = ({ fsPromises, path, dataDir, settingsFileName }: SettingsAccessorsDependencies) => {
  const settingsPath = path.join(dataDir, settingsFileName);

  const readSettingsFromDiskMigrated = async (): Promise<JsonValue> => {
    try {
      return JSON.parse(await fsPromises.readFile(settingsPath, 'utf8'));
    } catch {
      return {};
    }
  };

  const readSettingsStrict = async () => {
    let raw;
    try {
      raw = await fsPromises.readFile(settingsPath, 'utf8');
    } catch (error) {
      if (hasSettingsErrorCode(error) && error.code === 'ENOENT') {
        return {};
      }
      throw error;
    }
    const corruptSettingsError = (cause: unknown) =>
      new Error(`Settings file is corrupt or unreadable: ${settingsPath} (fix or remove it, then retry)`, { cause });

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw corruptSettingsError(error);
    }
    if (!isSettingsObject(parsed)) {
      throw corruptSettingsError(new Error('non-object payload'));
    }
    return parsed;
  };

  const writeSettingsToDisk = async (settings: JsonValue | RelayLegacySettings) => {
    await fsPromises.mkdir(path.dirname(settingsPath), { recursive: true });
    await writeFileDurable(settingsPath, JSON.stringify(settings, null, 2), { mode: 0o600, fsPromises });
    if (process.platform !== 'win32') {
      await fsPromises.chmod(settingsPath, 0o600);
    }
  };

  return { readSettingsFromDiskMigrated, readSettingsStrict, writeSettingsToDisk };
};
