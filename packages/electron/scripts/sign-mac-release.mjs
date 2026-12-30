import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCommand } from './mac-release-command.mjs';
import { writeMacReleaseFiles } from './mac-release-files.mjs';
import { withSigningKeychain } from './mac-signing-keychain.mjs';

const P12_VARIABLE = 'FORK_MAC_SIGNING_P12_BASE64';
const PASSWORD_VARIABLE = 'FORK_MAC_SIGNING_PASSWORD';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const readCertificate = ({ p12, 'password-file': passwordFile }, env) => {
  if (p12 || passwordFile) {
    if (!p12 || !passwordFile) throw new Error('--p12 and --password-file go together');
    return { p12: fs.readFileSync(p12), password: fs.readFileSync(passwordFile, 'utf8').replace(/\r?\n$/, '') };
  }
  const missing = [P12_VARIABLE, PASSWORD_VARIABLE].filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(' and ')} not set. A Mac release is signed with the fork's certificate or not at all: `
      + 'set both (repository secrets in CI), or pass --p12 and --password-file.',
    );
  }
  return { p12: Buffer.from(env[P12_VARIABLE], 'base64'), password: env[PASSWORD_VARIABLE].replace(/\r?\n$/, '') };
};

const appBuilderPath = () => {
  const from = (require, name) => createRequire(require.resolve(`${name}/package.json`));
  const builder = from(createRequire(import.meta.url), 'electron-builder');
  return from(from(builder, 'app-builder-lib'), 'builder-util')('app-builder-bin').appBuilderPath;
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      app: { type: 'string', default: path.join(packageDir, 'dist', 'mac-arm64', 'OpenChamber.app') },
      out: { type: 'string', default: path.join(packageDir, 'dist') },
      p12: { type: 'string' },
      'password-file': { type: 'string' },
    },
  });
  if (process.platform !== 'darwin') throw new Error('Signing a macOS app needs a Mac');
  const appPath = path.resolve(values.app);
  if (!fs.existsSync(appPath)) throw new Error(`No packaged app at ${appPath}`);
  const certificate = readCertificate(values, process.env);
  const appBuilder = appBuilderPath();

  await withSigningKeychain(certificate, ({ keychain }) => {
    runCommand('/usr/bin/codesign', [
      '--force', '--deep', '--timestamp=none',
      '--keychain', keychain,
      '--sign', 'OpenChamber Fork Signing',
      appPath,
    ], { label: 'codesign --sign' });
  });

  const files = writeMacReleaseFiles({ appPath, outDir: path.resolve(values.out), appBuilder });
  console.log(`[electron] signed ${files.version} and wrote ${[files.zipPath, files.blockmapPath, files.manifestPath].map((file) => path.basename(file)).join(', ')}`);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
