import childProcess from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { finalWritesSettled } from './final-writes.js';
import { createMachinesRuntime } from './wiring.js';

it('installs the upstream release npm has when the hub is a fork build', async () => {
  vi.stubEnv('OPENCHAMBER_NODE_INSTALL_SPEC', '');
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'oc-machines-'));
  const commands = [];
  // The machine behind `ssh` answers each remote command line.
  const ssh = vi.spyOn(childProcess, 'execFile').mockImplementation((file, args, options, done) => {
    commands.push(args.at(-1));
    done(null, args.at(-1).includes('command -v bun') ? '/usr/bin/bun' : '', '');
  });
  syncBuiltinESMExports();
  let addNode;
  const machines = createMachinesRuntime({
    dataDir,
    version: '2.11.2-fork.1',
    getServerId: async () => 'hub-server',
    readSettings: async () => ({}),
    globalEventHub: { subscribeStatus: () => () => {}, subscribeEvent: () => () => {} },
    extend: (hub) => {
      addNode = hub.addNode;
      return { registerRoutes: () => {} };
    },
  });
  try {
    // The fake machine never shows an installed command, so adding it stops after the install.
    await expect(addNode({ method: 'ssh', destination: 'me@box', port: 3000, command: null, install: true }))
      .rejects.toMatchObject({ code: 'openchamber_missing' });
    expect(commands.filter((command) => command.includes('add -g'))).toEqual([expect.stringMatching(/add -g @openchamber\/web@2\.11\.2'$/)]);
  } finally {
    ssh.mockRestore();
    syncBuiltinESMExports();
    machines.close();
    await finalWritesSettled();
    await fs.rm(dataDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  }
});
