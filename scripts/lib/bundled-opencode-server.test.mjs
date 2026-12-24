import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { bundledOpenCodeSourceFingerprint, devOpenCodeEnv, ensureBundledOpenCodeServer, isBundledOpenCodeServerCurrent } from './bundled-opencode-server.mjs';

test('a CLI the caller names wins and nothing is prepared', () => {
  let prepared = 0;
  const env = devOpenCodeEnv({ OPENCODE_BINARY: '/opt/opencode' }, () => { prepared += 1; return {}; });
  assert.deepEqual(env, { OPENCODE_BINARY: '/opt/opencode' });
  assert.equal(prepared, 0);
});

test('without one, the bundled server is prepared and used', () => {
  const env = devOpenCodeEnv({}, () => ({ OPENCHAMBER_BUNDLED_OPENCODE_SERVER_DIR: '/checkout/opencode-server' }));
  assert.deepEqual(env, { OPENCHAMBER_BUNDLED_OPENCODE_SERVER_DIR: '/checkout/opencode-server' });
});

test('a failed preparation stops at once and says what to run', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openchamber-bundled-opencode-'));
  try {
    const electron = path.join(root, 'packages', 'electron');
    fs.mkdirSync(path.join(electron, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(electron, 'package.json'), JSON.stringify({ devDependencies: { '@opencode/server': '2.3.0' } }));
    fs.writeFileSync(path.join(electron, 'scripts', 'prepare-opencode-server.mjs'), 'console.error("getaddrinfo ENOTFOUND registry.npmjs.org"); process.exit(1)\n');
    assert.throws(
      () => ensureBundledOpenCodeServer(root),
      /Could not prepare the bundled OpenCode server 2\.3\.0 \(.*ENOTFOUND registry\.npmjs\.org.*\).*prepare:opencode-server.*OPENCODE_BINARY/s,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a same-version bundle is stale when its OpenChamber build recipe changed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openchamber-bundle-revision-'));
  try {
    const electron = path.join(root, 'packages', 'electron');
    const web = path.join(root, 'packages', 'web');
    const artifact = path.join(electron, 'resources', 'opencode-server');
    fs.mkdirSync(path.join(artifact, 'assets'), { recursive: true });
    const recipe = [
      [web, 'prepare-opencode-server.mjs'],
      [web, 'opencode-bundle-env.mjs'],
      [web, 'retry-kind-plugin.mjs'],
      [web, 'wildcard-match-plugin.mjs'],
      [electron, 'prepare-opencode-server.mjs'],
      [electron, 'opencode-server-staging.mjs'],
      [electron, 'target-architecture.mjs'],
    ].map(([dir, name]) => path.join(dir, 'scripts', name));
    for (const file of recipe) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '// original recipe');
    }
    fs.writeFileSync(path.join(electron, 'package.json'), JSON.stringify({ devDependencies: { '@opencode/server': '2.5.1' } }));
    fs.writeFileSync(path.join(artifact, 'serve.mjs'), '');
    const manifestPath = path.join(artifact, 'assets', 'manifest.json');
    const manifest = { version: '2.5.1', platform: process.platform, arch: process.arch };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.equal(isBundledOpenCodeServerCurrent(root), false);
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, sourceFingerprint: bundledOpenCodeSourceFingerprint(root) }));
    assert.equal(ensureBundledOpenCodeServer(root), artifact);
    for (const file of recipe) {
      fs.writeFileSync(file, '// patched recipe');
      assert.equal(isBundledOpenCodeServerCurrent(root), false, `${path.relative(root, file)} changed`);
      fs.writeFileSync(file, '// original recipe');
      assert.equal(isBundledOpenCodeServerCurrent(root), true);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
