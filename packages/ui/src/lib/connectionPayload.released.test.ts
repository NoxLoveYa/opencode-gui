import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'bun:test';
import * as current from './connectionPayload';

// Phones and desktop apps of the last release must read the links this code makes, so its own parser
// reads them here. A checkout without the tag (a shallow or copied one) has no parser to ask.
const RELEASE = 'v2.12.0-fork.1';
const FILES = ['connectionPayload.ts', 'p256Point.ts', 'pairingHeaders.ts'];

const here = path.dirname(fileURLToPath(import.meta.url));
const released = FILES.map((file) => {
  try {
    return execFileSync('git', ['show', `${RELEASE}:packages/ui/src/lib/${file}`], { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  } catch {
    return null;
  }
});
const available = released.every((source) => source !== null);

// Inside node_modules so that the old sources resolve the same dependencies as the current ones.
const cache = path.resolve(here, '../../node_modules/.cache');
let directory = '';

const releasedParser = async (): Promise<typeof current> => {
  if (!directory) {
    mkdirSync(cache, { recursive: true });
    directory = mkdtempSync(path.join(cache, 'released-link-parser-'));
    FILES.forEach((file, index) => writeFileSync(path.join(directory, file), released[index] ?? ''));
  }
  return import(path.join(directory, 'connectionPayload.ts'));
};

afterAll(() => {
  if (directory) rmSync(directory, { recursive: true, force: true });
});

const serverId = 's'.repeat(43);
const hostEncPubJwk = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };
const lan = { type: 'lan' as const, url: 'http://192.168.1.20:3000', priority: 10 };
const relay = { type: 'relay' as const, relayUrl: 'wss://relay.openchamber.dev/ws', serverId, hostEncPubJwk, priority: 30 };

describe(`links read by the app released as ${RELEASE}`, () => {
  if (!available) {
    test.skip('needs the release tag', () => {});
    return;
  }

  for (const [name, candidates, compactVersion] of [
    ['a LAN address alone', [lan], '2'],
    ['a LAN address and the relay', [lan, relay], '3'],
  ] as const) {
    test(`keep the computer's identity with ${name}`, async () => {
      const payload = current.buildPairingConnectionPayload({ pairingId: 'pair', secret: 'secret', label: 'Studio', serverId, candidates: [...candidates] });
      const links = [current.encodePairingConnectionPayload(payload), current.encodeCompactPairingConnectionPayload(payload)];
      const parser = await releasedParser();

      expect(new URL(links[1]).searchParams.get('v')).toBe(compactVersion);
      for (const link of links) {
        const read = parser.parsePairingConnectionPayload(link);
        // The released apps take the ID from the field, else from the relay entry.
        expect(read?.serverId ?? read?.candidates.find((candidate) => candidate.type === 'relay')?.serverId).toBe(serverId);
        expect(read?.candidates.map((candidate) => candidate.type)).toEqual(candidates.map((candidate) => candidate.type));
      }
    });
  }
});
