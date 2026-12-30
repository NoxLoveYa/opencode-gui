import { afterAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';
import { assertTerms, isModelFile, mascotTerms, TERMS_FILE, withoutMascots } from './terms.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'mascot-terms-'));
const PACKAGE = path.join(import.meta.dirname, '..');
const LICENSE = path.join(PACKAGE, 'assets/LICENSE.md');

afterAll(() => rmSync(root, { recursive: true, force: true }));

const folder = () => mkdtempSync(path.join(root, 'case-'));

/** A real Vite build of a page that loads the package on demand, as the app does. */
async function bundle(specifier, plugin) {
  const source = folder();
  const out = path.join(source, 'out');
  writeFileSync(path.join(source, 'main.js'), `import(${JSON.stringify(specifier)}).then((mascots) => console.log(mascots));`);
  await build({
    root: source,
    configFile: false,
    logLevel: 'silent',
    plugins: [plugin],
    build: { outDir: out, rollupOptions: { input: path.join(source, 'main.js') } },
  });
  return { out, files: readdirSync(out, { recursive: true }).map(String) };
}

const entry = path.join(PACKAGE, 'src/index.ts').replaceAll('\\', '/');

describe('the terms of the models', () => {
  test('are built in beside them', async () => {
    const { out, files } = await bundle(entry, mascotTerms());
    const models = files.filter(isModelFile);
    expect(models).toHaveLength(3);
    for (const model of models) {
      expect(readFileSync(path.join(out, path.dirname(model), TERMS_FILE), 'utf8')).toContain('CC BY-NC-SA 4.0');
    }
  });

  test('are required wherever a model lies, whatever its hash', () => {
    const dir = folder();
    writeFileSync(path.join(dir, 'whale-a_B-9xYz.bin'), '');
    expect(() => assertTerms(dir)).toThrow('ships without its terms');
    writeFileSync(path.join(dir, TERMS_FILE), 'MIT');
    expect(() => assertTerms(dir)).toThrow('ships without its terms');
    copyFileSync(LICENSE, path.join(dir, TERMS_FILE));
    expect(assertTerms(dir)).toEqual(['whale-a_B-9xYz.bin']);
  });

  test('are not needed by a build without mascots, which refuses a model that gets in', async () => {
    const { files } = await bundle('@openchamber/mascots', withoutMascots());
    expect(files.filter(isModelFile)).toEqual([]);
    await expect(bundle(entry, withoutMascots())).rejects.toThrow('must not ship the mascot models');
  });
});
