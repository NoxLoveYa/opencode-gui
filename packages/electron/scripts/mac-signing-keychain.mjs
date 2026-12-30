import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCommand } from './mac-release-command.mjs';

const SECURITY = '/usr/bin/security';
const security = (args) => runCommand(SECURITY, args, { label: `security ${args[0]}` });

const searchList = () => security(['list-keychains', '-d', 'user']).stdout
  .split('\n').map((line) => line.trim().replace(/^"|"$/g, '')).filter(Boolean);

export const withSigningKeychain = async ({ p12, password }, use) => {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'openchamber-signing-')));
  const keychain = path.join(directory, 'signing.keychain-db');
  const keychainPassword = randomBytes(24).toString('hex');
  const ignore = () => {};
  const signals = ['SIGHUP', 'SIGINT', 'SIGTERM'];
  for (const signal of signals) process.on(signal, ignore);
  try {
    security(['create-keychain', '-p', keychainPassword, keychain]);
    security(['set-keychain-settings', '-lut', '3600', keychain]);
    security(['unlock-keychain', '-p', keychainPassword, keychain]);
    const file = path.join(directory, 'certificate.p12');
    fs.writeFileSync(file, p12, { mode: 0o600 });
    security(['import', file, '-f', 'pkcs12', '-k', keychain, '-P', password, '-T', '/usr/bin/codesign']);
    fs.rmSync(file);
    security(['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', keychainPassword, keychain]);
    security(['list-keychains', '-d', 'user', '-s', keychain, ...searchList().filter((entry) => entry !== keychain)]);
    return await use({ keychain });
  } finally {
    try {
      security(['list-keychains', '-d', 'user', '-s', ...searchList().filter((entry) => entry !== keychain)]);
      if (fs.existsSync(keychain)) security(['delete-keychain', keychain]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
      for (const signal of signals) process.off(signal, ignore);
    }
  }
};
