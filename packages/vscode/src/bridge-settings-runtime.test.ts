import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withSettingsFileLock } from '../../web/server/lib/settings/settings-lock.js';
import { flattenPreferences, VSCODE_SETTINGS_SURFACE } from './settings-files';

const home = process.env.OPENCHAMBER_VSCODE_SAVE_TEST_HOME;

if (!home) {
  test('VS Code settings saves run in a process with its own home directory', { timeout: 60_000 }, () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-vscode-settings-'));
    try {
      const child = spawnSync(process.execPath, ['test', '--conditions=openchamber-source', fileURLToPath(import.meta.url)], {
        env: { ...process.env, HOME: scratch, USERPROFILE: scratch, OPENCHAMBER_VSCODE_SAVE_TEST_HOME: scratch },
        stdio: 'inherit',
        timeout: 60_000,
      });
      assert.equal(child.status, 0);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
} else {
  describe('persistSettings', () => {
    const directory = path.join(home, '.config', 'openchamber');
    const preferencesPath = path.join(directory, 'preferences.json');
    let persistSettings: typeof import('./bridge-settings-runtime').persistSettings;
    const SAVE_DEADLINE_MS = 25_000;
    let skippedMs = 0;
    let restoreClock: () => void;

    before(async () => {
      assert.equal(os.homedir(), home);
      const bunTest = 'bun:test';
      const { mock, spyOn } = await import(bunTest);
      mock.module('vscode', () => ({
        workspace: { workspaceFolders: [] },
        window: { activeColorTheme: { kind: 1 } },
        ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
      }));
      ({ persistSettings } = await import('./bridge-settings-runtime'));
      const now = performance.now.bind(performance);
      const clock = spyOn(performance, 'now').mockImplementation(() => now() + skippedMs);
      restoreClock = () => clock.mockRestore();
    });

    beforeEach(async () => {
      skippedMs = 0;
      fs.rmSync(directory, { recursive: true, force: true });
      await persistSettings({});
      fs.rmSync(directory, { recursive: true, force: true });
      fs.mkdirSync(directory, { recursive: true });
    });

    after(() => restoreClock());

    const readPreferences = () =>
      flattenPreferences(JSON.parse(fs.readFileSync(preferencesPath, 'utf8')).fields, VSCODE_SETTINGS_SURFACE);

    test('two overlapping saves both keep their keys', async () => {
      const [a, b] = await Promise.all([
        persistSettings({ fontSize: 120 }),
        persistSettings({ themeId: 'flexoki-dark' }),
      ]);

      assert.equal(a.fontSize, 120);
      assert.equal(b.fontSize, 120);
      assert.equal(b.themeId, 'flexoki-dark');
      const fields = readPreferences();
      assert.equal(fields.fontSize, 120);
      assert.equal(fields.themeId, 'flexoki-dark');
    });

    test('overlapping saves of one key apply in the order they were made', async () => {
      const changes = [
        { fontSize: 90, themeId: 'flexoki-dark' },
        { fontSize: 100, lightThemeId: 'flexoki-light' },
        { fontSize: 110, darkThemeId: 'flexoki-dark' },
        { fontSize: 120, terminalFontSize: 14 },
        { fontSize: 130, padding: 110 },
        { fontSize: 140, cornerRadius: 12 },
      ];
      const keys = [...new Set(changes.flatMap((change) => Object.keys(change)))];
      const pick = (settings: Awaited<ReturnType<typeof persistSettings>>) =>
        Object.fromEntries(keys.filter((key) => settings[key] !== undefined).map((key) => [key, settings[key]]));

      const answers = await Promise.all(changes.map((change) => persistSettings(change)));

      assert.deepEqual(answers.map(pick), changes.map((_, index) => Object.assign({}, ...changes.slice(0, index + 1))));
      assert.equal(readPreferences().fontSize, 140);
    });

    test('a save whose time ran out in the queue rejects without writing and the next one still runs', async () => {
      await persistSettings({ fontSize: 100 });
      const written = fs.readFileSync(preferencesPath, 'utf8');
      const expired = persistSettings({ fontSize: 130 });
      skippedMs = SAVE_DEADLINE_MS;

      await assert.rejects(expired, /timed out/);
      assert.equal(fs.readFileSync(preferencesPath, 'utf8'), written);
      assert.equal((await persistSettings({ themeId: 'flexoki-light' })).fontSize, 100);
      assert.equal(readPreferences().themeId, 'flexoki-light');
    });

    test('a save waits for a held lock only for the time it has left', { timeout: 15_000 }, async () => {
      await withSettingsFileLock(path.join(directory, 'settings.json'), async () => {
        const started = Date.now();
        const save = persistSettings({ fontSize: 130 });
        skippedMs = SAVE_DEADLINE_MS - 100;
        await assert.rejects(save, { code: 'SOURCE_CONTROL_LOCK_BUSY' });
        assert.ok(Date.now() - started < 5_000, 'the save waited longer for the lock than its deadline allowed');
      });

      assert.equal(fs.existsSync(preferencesPath), false);
    });

    test('a save that gets the lock after its deadline rejects without writing', async () => {
      const late = persistSettings({ fontSize: 130 });
      await Promise.resolve();
      skippedMs = SAVE_DEADLINE_MS;

      await assert.rejects(late, /timed out/);
      assert.equal(fs.existsSync(preferencesPath), false);
      assert.equal((await persistSettings({ themeId: 'flexoki-light' })).themeId, 'flexoki-light');
    });

    test('a save that fails rejects only its caller and the next one still runs', async () => {
      // SAFETY: persistSettings only reads `context.globalState.get` and `.update`, stubbed here.
      const failingContext = {
        context: { globalState: { get: () => undefined, update: async () => { throw new Error('mirror failed'); } } },
      } as never;
      const failing = persistSettings({ fontSize: 130 }, failingContext);
      const next = persistSettings({ themeId: 'flexoki-light' });

      await assert.rejects(failing, /mirror failed/);
      assert.equal((await next).themeId, 'flexoki-light');
      assert.equal(readPreferences().themeId, 'flexoki-light');
    });
  });
}
