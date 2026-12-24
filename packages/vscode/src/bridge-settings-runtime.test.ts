import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { flattenPreferences, VSCODE_SETTINGS_SURFACE } from './settings-files';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-vscode-settings-'));
const originalEnv = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
const directory = path.join(home, '.config', 'openchamber');
const preferencesPath = path.join(directory, 'preferences.json');

let persistSettings: typeof import('./bridge-settings-runtime').persistSettings;

before(async () => {
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  const bunTest = 'bun:test';
  const { mock } = await import(bunTest);
  mock.module('vscode', () => ({
    workspace: { workspaceFolders: [] },
    window: { activeColorTheme: { kind: 1 } },
    ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3, HighContrastLight: 4 },
  }));
  ({ persistSettings } = await import('./bridge-settings-runtime'));
});

beforeEach(async () => {
  fs.rmSync(directory, { recursive: true, force: true });
  await persistSettings({});
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
});

after(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(home, { recursive: true, force: true });
});

const readPreferences = () =>
  flattenPreferences(JSON.parse(fs.readFileSync(preferencesPath, 'utf8')).fields, VSCODE_SETTINGS_SURFACE);

describe('persistSettings', () => {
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
    const sizes = [90, 100, 110, 120, 130, 140, 150, 160];

    const answers = await Promise.all(sizes.map((fontSize) => persistSettings({ fontSize })));

    assert.deepEqual(answers.map((answer) => answer.fontSize), sizes);
    assert.equal(readPreferences().fontSize, 160);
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
