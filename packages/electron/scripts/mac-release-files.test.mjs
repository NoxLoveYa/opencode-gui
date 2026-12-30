import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { designatedRequirement, FORK_MAC_CERTIFICATE_SHA1, writeMacReleaseFiles } from './mac-release-files.mjs';

const BUNDLE_ID = 'dev.openchamber.desktop';

const fixture = (context, requirement) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-release-'));
  context.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  const run = (file, args) => {
    const tool = path.basename(file);
    if (tool === 'plutil') return { stdout: args[1] === 'CFBundleIdentifier' ? `${BUNDLE_ID}\n` : '2.12.1-fork.2\n' };
    if (tool === 'codesign' && args[0] === '--display') return { stdout: `designated => ${requirement}\n` };
    if (tool === 'ditto') fs.writeFileSync(args.at(-1), 'zipped app');
    if (tool === 'app-builder') fs.writeFileSync(args.at(-1), 'blocks');
    return { stdout: '' };
  };
  const write = () => writeMacReleaseFiles({
    appPath: path.join(outDir, 'OpenChamber.app'),
    outDir,
    appBuilder: 'app-builder',
    run,
    now: () => new Date('2026-12-30T12:00:00Z'),
  });
  return { outDir, write };
};

test('writes the manifest installed Macs read, describing the zip it made', (context) => {
  const { outDir, write } = fixture(context, designatedRequirement(BUNDLE_ID, FORK_MAC_CERTIFICATE_SHA1));
  write();
  assert.deepEqual(fs.readdirSync(outDir).sort(), [
    'OpenChamber-2.12.1-fork.2-mac-arm64.zip',
    'OpenChamber-2.12.1-fork.2-mac-arm64.zip.blockmap',
    'signed-mac.yml',
  ]);
  assert.equal(fs.readFileSync(path.join(outDir, 'signed-mac.yml'), 'utf8'), [
    'version: 2.12.1-fork.2',
    'minimumSystemVersion: 22.0.0',
    'files:',
    '  - url: OpenChamber-2.12.1-fork.2-mac-arm64.zip',
    `    sha512: ${createHash('sha512').update('zipped app').digest('base64')}`,
    '    size: 10',
    "releaseDate: '2026-12-30T12:00:00.000Z'",
    '',
  ].join('\n'));
});

test('publishes nothing that installed apps would refuse', (context) => {
  for (const requirement of [
    'cdhash H"d10bed6758bde3b8a8d92da1e46037bbb41049bf"',
    designatedRequirement(BUNDLE_ID, 'a'.repeat(40)),
    designatedRequirement('dev.openchamber.other', FORK_MAC_CERTIFICATE_SHA1),
  ]) {
    const { outDir, write } = fixture(context, requirement);
    fs.writeFileSync(path.join(outDir, 'signed-mac.yml'), 'version: 1.0.0\n');
    assert.throws(write, /Refusing to publish/);
    assert.deepEqual(fs.readdirSync(outDir), []);
  }
});
