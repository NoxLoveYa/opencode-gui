import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../assets');
const MODELS = readdirSync(ASSETS).filter((name) => name.endsWith('.bin')).map((name) => name.slice(0, -'.bin'.length));
const MODEL_FILE = new RegExp(`^(?:${MODELS.join('|')})(?:[-.][\\w-]+)?\\.bin$`);

export const TERMS_FILE = 'MASCOT-LICENSE.md';
const readTerms = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const terms = () => readTerms(path.join(ASSETS, 'LICENSE.md'));

export const isModelFile = (file) => MODEL_FILE.test(path.basename(file));

export function assertTerms(dir) {
  const expected = terms();
  const models = readdirSync(dir, { recursive: true }).map(String).filter(isModelFile);
  for (const model of models) {
    const beside = path.join(dir, path.dirname(model), TERMS_FILE);
    if (!existsSync(beside) || readTerms(beside) !== expected) {
      throw new Error(`${path.join(dir, model)} ships without its terms: ${beside} must hold packages/mascots/assets/LICENSE.md`);
    }
  }
  return models;
}

export function mascotTerms() {
  return {
    name: 'openchamber-mascot-terms',
    apply: 'build',
    generateBundle(_options, bundle) {
      const folders = new Set(Object.keys(bundle).filter(isModelFile).map((file) => path.posix.dirname(file)));
      for (const folder of folders) {
        this.emitFile({ type: 'asset', fileName: path.posix.join(folder, TERMS_FILE), source: terms() });
      }
    },
    writeBundle({ dir }) {
      assertTerms(dir);
    },
  };
}

const STUB = '\0openchamber-without-mascots';

export function withoutMascots() {
  return {
    name: 'openchamber-without-mascots',
    enforce: 'pre',
    resolveId: (id) => (id === '@openchamber/mascots' ? STUB : null),
    load: (id) => (id === STUB ? "export function createMascotView() { throw new Error('this build has no mascots'); }" : null),
    generateBundle(_options, bundle) {
      const found = Object.keys(bundle).find(isModelFile);
      if (found) this.error(`${found}: this build must not ship the mascot models`);
    },
  };
}
