import { expect, test } from 'bun:test';

import { startWithLocalServerEnv } from './local-server-config.mjs';

const config = { uiPassword: 'secret', bindHost: '127.0.0.1', lanActive: false, lanBlockedReason: null };
const paths = { distDir: 'dist', registryId: 'test', opencodeCwd: 'cwd' };

test('the server starts with the password and nothing launched later inherits it', async () => {
  const env = { OPENCHAMBER_UI_PASSWORD_FILE: '/secret' };

  const handle = await startWithLocalServerEnv(env, config, paths, async () => env.OPENCHAMBER_UI_PASSWORD);

  expect(handle).toBe('secret');
  expect(env.OPENCHAMBER_UI_PASSWORD).toBeUndefined();
  expect(env.OPENCHAMBER_UI_PASSWORD_FILE).toBeUndefined();

  await expect(startWithLocalServerEnv(env, config, paths, async () => { throw new Error('no port'); })).rejects.toThrow('no port');
  expect(env.OPENCHAMBER_UI_PASSWORD).toBeUndefined();
});
