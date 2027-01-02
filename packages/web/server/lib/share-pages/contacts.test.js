import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createContactStore } from './contacts.js';

const directories = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

const verified = (accountId) => ({ accountId, root: `root-${accountId}`, incarnation: '1', head: { seq: 1, digest: 'd' } });
const details = { email: null, label: 'L', name: null };

describe('two servers on one data folder', () => {
  it('keeps the contact the other server pinned', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'openchamber-contacts-'));
    directories.push(dataDir);
    const first = createContactStore({ fsPromises: fs, path, dataDir });
    const second = createContactStore({ fsPromises: fs, path, dataDir });
    await second.get('own', 'a');

    await first.pin('own', verified('a'), details);
    await second.pin('own', verified('b'), details);

    const reopened = createContactStore({ fsPromises: fs, path, dataDir });
    expect(await reopened.get('own', 'a')).toMatchObject({ root: 'root-a' });
    expect(await reopened.get('own', 'b')).toMatchObject({ root: 'root-b' });
  });
});
