// The OpenCode server the desktop app bundles, staged from this checkout, for dev tooling that needs the
// pinned OpenCode rather than whatever `opencode` is on PATH. The web server runs it when
// OPENCHAMBER_BUNDLED_OPENCODE_SERVER_DIR names the folder (packages/electron/opencode-server).
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { resolveBunExecutable } from './bun-executable.mjs';

// Bundling takes seconds and the native packages are small; past this, the network is the problem.
const PREPARE_TIMEOUT_MS = 180_000;

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const BUILD_RECIPE = [
  'web/scripts/prepare-opencode-server.mjs',
  'web/scripts/opencode-bundle-env.mjs',
  'web/scripts/opencode-session-plugins.mjs',
  'web/scripts/pacote-git-fallback-plugin.mjs',
  'web/scripts/retry-kind-plugin.mjs',
  'web/scripts/wildcard-match-plugin.mjs',
  'electron/scripts/prepare-opencode-server.mjs',
  'electron/scripts/opencode-server-staging.mjs',
  'electron/scripts/target-architecture.mjs',
  'electron/scripts/opencode-process-probe.c',
];

// Bundled through a virtual module that a build plugin resolves, so no import in opencode-server names them.
const PLUGIN_SOURCES = ['web/server/lib/session-lead/lead-policy.ts'];

const SOURCE_FILE = /\.(?:[cm]?js|ts)$/;
const TEST_FILE = /\.(?:test|fixture)\./;
const RELATIVE_IMPORT = /(?:^(?:import|export)\b(?!\s+type\b)[^'";]*?\bfrom\s*|^import\s+|\bimport\(\s*)['"](\.{1,2}\/[^'"]+)['"]/gm;

const bundledServerSources = (packagesDir) => {
  const folder = path.join(packagesDir, 'web', 'opencode-server');
  const sources = new Set([
    ...fs.readdirSync(folder)
      .filter((name) => SOURCE_FILE.test(name) && !TEST_FILE.test(name))
      .map((name) => path.join(folder, name)),
    ...PLUGIN_SOURCES.map((name) => path.join(packagesDir, name)),
  ]);
  for (const file of sources) {
    for (const [, specifier] of fs.readFileSync(file, 'utf8').matchAll(RELATIVE_IMPORT)) {
      const target = path.resolve(path.dirname(file), specifier);
      const source = [target, target.replace(/\.js$/, '.ts')].find((candidate) => fs.existsSync(candidate));
      if (!source) throw new Error(`Cannot find ${specifier}, imported by ${file}`);
      sources.add(source);
    }
  }
  return [...sources].map((file) => path.relative(packagesDir, file).split(path.sep).join('/')).sort();
};

export const bundledOpenCodeSourceFingerprint = (repoRoot) => {
  const packagesDir = path.resolve(repoRoot, 'packages');
  const hash = createHash('sha256');
  for (const file of [...BUILD_RECIPE, ...bundledServerSources(packagesDir)]) {
    hash.update(createHash('sha256').update(fs.readFileSync(path.join(packagesDir, file))).digest());
  }
  return hash.digest('hex');
};

export const isBundledOpenCodeServerCurrent = (repoRoot) => {
  const electronDir = path.join(repoRoot, 'packages', 'electron');
  const dir = path.join(electronDir, 'resources', 'opencode-server');
  const manifestPath = path.join(dir, 'assets', 'manifest.json');
  if (!fs.existsSync(path.join(dir, 'serve.mjs')) || !fs.existsSync(manifestPath)) return false;
  const manifest = readJson(manifestPath);
  const version = readJson(path.join(electronDir, 'package.json')).devDependencies['@opencode/server'];
  return manifest.version === version && manifest.platform === process.platform && manifest.arch === process.arch
    && manifest.sourceFingerprint === bundledOpenCodeSourceFingerprint(repoRoot);
};

// Stages the server for this machine when the existing bundle is missing or stale.
// A failure throws at once with what to run by hand: preparing downloads the native packages from npm.
export const ensureBundledOpenCodeServer = (repoRoot) => {
  const electronDir = path.join(repoRoot, 'packages', 'electron');
  const dir = path.join(electronDir, 'resources', 'opencode-server');
  const version = readJson(path.join(electronDir, 'package.json')).devDependencies['@opencode/server'];
  if (isBundledOpenCodeServerCurrent(repoRoot)) return dir;
  const env = { ...process.env };
  delete env.OPENCHAMBER_TARGET_ARCH;
  delete env.ELECTRON_BUILDER_ARCH;
  delete env.OPENCHAMBER_OPENCODE_SERVER_PLATFORM;
  const result = spawnSync(resolveBunExecutable(), ['./scripts/prepare-opencode-server.mjs'], {
    cwd: electronDir,
    env,
    encoding: 'utf8',
    timeout: PREPARE_TIMEOUT_MS,
    windowsHide: true,
  });
  if (result.status !== 0 || !isBundledOpenCodeServerCurrent(repoRoot)) {
    const reason = result.error?.code === 'ETIMEDOUT'
      ? `it did not finish in ${PREPARE_TIMEOUT_MS / 1000} s`
      : (result.error?.message ?? (result.stderr || result.stdout || `exit ${result.status}`).trim().split('\n').slice(-3).join(' '));
    throw new Error(`Could not prepare the bundled OpenCode server ${version} (${reason}). It downloads native packages from npm: `
      + 'run `bun run --cwd packages/electron prepare:opencode-server` with network access, or set OPENCODE_BINARY to an OpenCode CLI.');
  }
  return dir;
};

export const bundledOpenCodeServerEnv = (repoRoot) => ({
  OPENCHAMBER_BUNDLED_OPENCODE_SERVER_DIR: ensureBundledOpenCodeServer(repoRoot),
});

// What a dev instance runs as OpenCode: a CLI the caller names in OPENCODE_BINARY first, else the
// checkout's pinned bundled server, prepared only when it is needed.
export const devOpenCodeEnv = (callerEnv, prepareBundled) => (
  callerEnv.OPENCODE_BINARY ? { OPENCODE_BINARY: callerEnv.OPENCODE_BINARY } : prepareBundled()
);
