import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runCommand } from './mac-release-command.mjs';
import { verifyUpdateManifest } from './verify-update-manifest.mjs';

export const FORK_MAC_CERTIFICATE_SHA1 = '5A95BCE05463E5974575812560AD3EE2FE58B908';

export const FORK_MAC_MANIFEST = 'signed-mac.yml';

// external: https://www.electron.build/auto-update.html#updateinfo The Darwin kernel release; 22 is the floor for Electron 45, as in finalize-latest-yml.mjs.
const MINIMUM_DARWIN_VERSION = '22.0.0';

export const designatedRequirement = (bundleId, certificateSha1) => (
  `identifier "${bundleId}" and certificate leaf = H"${certificateSha1.toLowerCase()}"`
);

const assertStableSignature = ({ appPath, requirement, run }) => {
  const { stdout } = run('/usr/bin/codesign', ['--display', '--requirements', '-', appPath], { label: 'codesign --display' });
  const actual = /^(?:# )?designated => (.+)$/m.exec(stdout)?.[1]?.trim();
  if (actual !== requirement) {
    throw new Error(
      `Refusing to publish ${path.basename(appPath)}: its designated requirement is ${actual ?? 'missing'}, `
      + `and installed apps only accept ${requirement}. Sign it with the fork's certificate.`,
    );
  }
  // external: https://github.com/Squirrel/Squirrel.Mac/blob/fffea30e4a339a7f7d69a3391314b72548d209bd/Squirrel/SQRLCodeSignature.m the check Squirrel.Mac runs on a downloaded update.
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--all-architectures', `-R=${requirement}`, appPath], { label: 'codesign --verify' });
};

export const writeMacReleaseFiles = ({
  appPath,
  outDir,
  appBuilder,
  certificateSha1 = FORK_MAC_CERTIFICATE_SHA1,
  run = runCommand,
  now = () => new Date(),
}) => {
  const manifestPath = path.join(outDir, FORK_MAC_MANIFEST);
  fs.rmSync(manifestPath, { force: true });

  const readPlist = (key) => run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(appPath, 'Contents', 'Info.plist')], { label: 'plutil' }).stdout.trim();
  const bundleId = readPlist('CFBundleIdentifier');
  const version = readPlist('CFBundleShortVersionString');
  assertStableSignature({ appPath, requirement: designatedRequirement(bundleId, certificateSha1), run });

  const zipName = `OpenChamber-${version}-mac-arm64.zip`;
  const zipPath = path.join(outDir, zipName);
  fs.rmSync(zipPath, { force: true });
  run('/usr/bin/ditto', ['-c', '-k', '--keepParent', appPath, zipPath], { label: 'ditto' });
  const blockmapPath = `${zipPath}.blockmap`;
  run(appBuilder, ['blockmap', '--input', zipPath, '--output', blockmapPath], { label: 'app-builder blockmap' });

  const bytes = fs.readFileSync(zipPath);
  fs.writeFileSync(manifestPath, [
    `version: ${version}`,
    `minimumSystemVersion: ${MINIMUM_DARWIN_VERSION}`,
    'files:',
    `  - url: ${zipName}`,
    `    sha512: ${createHash('sha512').update(bytes).digest('base64')}`,
    `    size: ${bytes.length}`,
    `releaseDate: '${now().toISOString()}'`,
    '',
  ].join('\n'));
  verifyUpdateManifest({ manifestPath, artifactPaths: [zipPath], expectedVersion: version });
  return { version, zipPath, blockmapPath, manifestPath };
};
