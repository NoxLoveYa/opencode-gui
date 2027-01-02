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

test('a same-version bundle is stale when a source it is built from changed', () => {
  const repo = path.resolve(import.meta.dirname, '..', '..');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openchamber-bundle-revision-'));
  try {
    const packages = path.join(root, 'packages');
    for (const dir of ['web/opencode-server', 'web/server/lib', 'web/scripts', 'electron/scripts']) {
      fs.cpSync(path.join(repo, 'packages', dir), path.join(packages, dir), { recursive: true });
    }
    const electron = path.join(packages, 'electron');
    const artifact = path.join(electron, 'resources', 'opencode-server');
    fs.mkdirSync(path.join(artifact, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(electron, 'package.json'), JSON.stringify({ devDependencies: { '@opencode/server': '2.5.1' } }));
    fs.writeFileSync(path.join(artifact, 'serve.mjs'), '');
    const manifestPath = path.join(artifact, 'assets', 'manifest.json');
    const manifest = { version: '2.5.1', platform: process.platform, arch: process.arch };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.equal(isBundledOpenCodeServerCurrent(root), false);
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, sourceFingerprint: bundledOpenCodeSourceFingerprint(root) }));
    assert.equal(ensureBundledOpenCodeServer(root), artifact);

    const currentAfterEditing = (name) => {
      const file = path.join(packages, name);
      const original = fs.existsSync(file) ? fs.readFileSync(file) : null;
      fs.appendFileSync(file, '\n// patched\n');
      const current = isBundledOpenCodeServerCurrent(root);
      if (original) fs.writeFileSync(file, original);
      else fs.rmSync(file);
      return current;
    };
    for (const name of [
      'web/scripts/prepare-opencode-server.mjs',
      'web/scripts/opencode-bundle-env.mjs',
      'web/scripts/opencode-session-plugins.mjs',
      'web/server/lib/session-lead/lead-policy.ts',
      'web/server/lib/opencode/model-request-hooks.ts',
      'web/scripts/pacote-git-fallback-plugin.mjs',
      'web/scripts/retry-kind-plugin.mjs',
      'web/scripts/wildcard-match-plugin.mjs',
      'electron/scripts/prepare-opencode-server.mjs',
      'electron/scripts/opencode-server-staging.mjs',
      'electron/scripts/target-architecture.mjs',
      'electron/scripts/opencode-process-probe.c',
      'web/opencode-server/wildcard-match.mjs',
      'web/opencode-server/server.mjs',
      'web/server/lib/system-ca.ts',
      'web/server/lib/opencode/atomic-write.ts',
      'web/opencode-server/added-source.mjs',
    ]) {
      assert.equal(currentAfterEditing(name), false, `${name} changed`);
    }
    for (const name of [
      'web/opencode-server/wildcard-match.test.mjs',
      'web/opencode-server/http1-fetch-test.fixture.mjs',
      'web/opencode-server/added-source.test.mjs',
    ]) {
      assert.equal(currentAfterEditing(name), true, `${name} changed`);
    }
    assert.equal(isBundledOpenCodeServerCurrent(root), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
