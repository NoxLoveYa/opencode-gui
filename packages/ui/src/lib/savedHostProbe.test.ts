import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import type { DesktopHost } from './desktopHosts';
import { runPendingDesktopHostActions, activateDesktopHost } from './desktopHostActions';
import { getRuntimeApiBaseUrl } from './runtime-switch';
import { OtherMachineError } from './savedHostIdentity';
import { probeSavedDesktopHost } from './savedHostProbe';
import { serveTestHttp } from './test-http-server';

const probes: string[] = [];
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
let savedHosts: DesktopHost[] = [];
let shellStatus = 'ok';
const invoke = async (command: string, args?: { clientToken?: string; expectedServerId?: string }) => {
  if (command === 'desktop_hosts_get') return { hosts: savedHosts };
  if (command === 'desktop_take_pending_host_actions') return [{ type: 'other-machine' }];
  probes.push(`${command} ${args?.clientToken}${args?.expectedServerId ? ` for ${args.expectedServerId}` : ''}`);
  return { status: shellStatus, latencyMs: 1 };
};

beforeAll(() => void Object.defineProperty(globalThis, 'window', { configurable: true, value: { __OPENCHAMBER_DESKTOP__: { invoke }, __OPENCHAMBER_ELECTRON__: { runtime: 'electron' } } }));
afterAll(() => {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

const RELAY = { relayUrl: 'wss://relay.test/ws', serverId: 'relayed', hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } };
const statusOf = async (saved: Partial<DesktopHost>, answer: { serverId?: string }, status = 200) => {
  const asked: string[] = [];
  const server = await serveTestHttp((request, response) => {
    asked.push(`${request.url} ${request.headers.authorization ?? ''}${request.headers['x-door'] ?? ''}`.trim());
    response.statusCode = status;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(answer));
  });
  try {
    const url = `${server.url}?x=1`;
    const host: DesktopHost = { id: 'box', label: 'Box', url, clientToken: 'token', requestHeaders: { 'X-Door': 'door' }, ...saved };
    return { status: (await probeSavedDesktopHost(host, url)).status, asked };
  } finally {
    server.close();
  }
};

afterEach(() => {
  probes.splice(0);
  shellStatus = 'ok';
});

test('a machine whose address answers as another server is refused and gets no token or headers', async () => {
  expect(await statusOf({ serverId: 'box' }, { serverId: 'other' })).toEqual({ status: 'other-machine', asked: ['/health'] });
  expect(probes).toEqual([]);
});

test('its own server, one that names none and one behind a proxy are probed as before', async () => {
  for (const [answer, status] of [[{ serverId: 'box' }, 200], [{}, 200], [{ serverId: 'other' }, 403]] as const) {
    expect((await statusOf({ serverId: 'box' }, answer, status)).status).toBe('ok');
  }
  // The probe is told which computer to expect, so an address that does not say gets no token.
  expect(probes).toEqual(Array(3).fill('desktop_host_probe token for box'));
});

test('a machine without a saved id, with a relay, or with nothing to send asks nothing more than before', async () => {
  expect((await statusOf({}, { serverId: 'other' })).asked).toEqual([]);
  expect((await statusOf({ serverId: 'box', relay: RELAY }, { serverId: 'other' })).asked).toEqual([]);
  expect((await statusOf({ serverId: 'box', clientToken: undefined, requestHeaders: undefined }, { serverId: 'other' })).asked).toEqual([]);
  expect(probes).toEqual(['desktop_host_probe token', 'desktop_host_probe token for relayed', 'desktop_host_probe undefined for box']);
});

// The machine list switches without showing a probe first.
test('switching from the machine list leaves the runtime alone unless the address may get the sign-in', async () => {
  // Another server answers by name; behind a proxy that hides /health only the shell's probe can tell.
  for (const [status, shell] of [[200, 'ok'], [403, 'wrong-service']] as const) {
    shellStatus = shell;
    const server = await serveTestHttp((_request, response) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ serverId: 'other' }));
    });
    try {
      savedHosts = [{ id: 'box', label: 'Box', url: server.url.toString(), serverId: 'box', clientToken: 'token' }];
      const before = getRuntimeApiBaseUrl();
      await expect(activateDesktopHost('box')).rejects.toBeInstanceOf(OtherMachineError);
      expect(getRuntimeApiBaseUrl()).toBe(before);
    } finally {
      server.close();
    }
  }
});

test('a window the shell refused to open is reported to the person', async () => {
  const failures: string[] = [];
  await runPendingDesktopHostActions((failure) => failures.push(failure), async () => null);
  expect(failures).toEqual(['other-machine']);
});
