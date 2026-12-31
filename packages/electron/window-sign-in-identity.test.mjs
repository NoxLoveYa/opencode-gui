import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installNativeElectron } from './test-support/native-electron.mjs';

const scenario = process.env.OPENCHAMBER_SIGN_IN_IDENTITY_TEST;
const SAVED = 'https://saved.example.test';
const LOCAL = 'http://127.0.0.1:3901';
const PAGE = 'openchamber-ui://app/index.html';

if (!scenario) {
  for (const [name, mode] of [
    ['reopening the main window restores the page and session on the confirmed computer', 'reopen-same'],
    ['reopening does not sign in to another computer at the saved address and opens this one', 'reopen-other'],
    ['a host link does not sign in to another computer at the saved address', 'link-other'],
    ['a saved address refused at startup gets no sign-in from the running window or its reload', 'startup-other'],
    ['a paired computer reopens to choose its transport in the page, and its notifications sign in to the confirmed address', 'paired-reopen-same'],
    ['a paired computer reopens on itself without sending its sign-in to another computer at its direct address', 'paired-reopen-other'],
    ['the notifications of a paired computer send nothing to another computer at its direct address', 'paired-stream-other'],
    ['a new window for a paired default computer leaves the direct address to the page', 'paired-new-window'],
    ['a proxy that lost its server is an unreachable computer, not another one', 'gateway-window'],
    ['notifications send no sign-in to a proxy that lost its server', 'gateway-stream'],
  ]) {
    test(name, () => {
      const directory = mkdtempSync(path.join(os.tmpdir(), 'oc-sign-in-identity-'));
      try {
        const result = spawnSync(process.execPath, [
          '--conditions=openchamber-source',
          '--import', new URL('../web/scripts/register-server-sources.mjs', import.meta.url).href,
          fileURLToPath(import.meta.url),
        ], {
          env: { ...process.env, OPENCHAMBER_SIGN_IN_IDENTITY_TEST: mode, OPENCHAMBER_DATA_DIR: directory },
          encoding: 'utf8',
          timeout: 20_000,
          killSignal: 'SIGKILL',
          windowsHide: true,
        });
        assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    });
  }
} else {
  process.on('unhandledRejection', (error) => {
    console.error(error);
    process.exit(1);
  });
  const directory = process.env.OPENCHAMBER_DATA_DIR;
  process.resourcesPath = directory;
  // A launch on the saved computer needs no local server. The other scenarios start
  // on a stand-in dev server and move to the bundled UI once the app is up.
  const startsOnSaved = scenario === 'startup-other';
  const paired = scenario.startsWith('paired');
  process.env.OPENCHAMBER_SKIP_LOCAL_SERVER = startsOnSaved ? '1' : '0';
  process.env.OPENCHAMBER_SERVER_URL = '';
  process.env.OPENCHAMBER_ELECTRON_DEV = '1';
  process.env.OPENCHAMBER_ELECTRON_USE_BUNDLED_UI = startsOnSaved ? '1' : '0';
  process.env.OPENCHAMBER_HMR_API_PORT = '3901';
  process.env.OPENCHAMBER_HMR_UI_PORT = '5173';
  process.env.SHELL = '/bin/nu';
  delete process.env.OPENCHAMBER_ELECTRON_USE_PACKAGED_UI;
  writeFileSync(path.join(directory, 'settings.json'), JSON.stringify({
    desktopMiniChatGlobalShortcut: '',
    desktopQuakeModeEnabled: false,
    // Close releases the window on every platform: the tray does it off macOS.
    desktopMinimizeToTrayEnabled: true,
    desktopLocalClientToken: 'local-token',
    desktopDefaultHostId: ['startup-other', 'paired-new-window'].includes(scenario) ? 'saved' : 'local',
    desktopHosts: [{
      id: 'saved', label: 'Saved', url: SAVED, apiUrl: SAVED,
      clientToken: 'saved-token', requestHeaders: { 'X-Saved': 'saved-secret' },
      ...(paired
        ? { relay: { relayUrl: 'wss://relay.example.test', serverId: 'server-saved', hostEncPubJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } } }
        : { serverId: 'server-saved' }),
    }],
  }));

  // Which computer answers at the saved address. It can change while the app runs.
  let answering = ['startup-other', 'paired-new-window'].includes(scenario) ? 'server-other' : 'server-saved';
  // The status a reverse proxy there answers with while its server is down.
  let gatewayError = 0;
  const sent = [];
  const record = (url, options) => sent.push({ url: String(url), headers: new Headers(options?.headers) });
  const signInsSent = () => sent.filter(({ url, headers }) => url.startsWith(SAVED) && (headers.has('authorization') || headers.has('x-saved')));

  const ready = Promise.withResolvers();
  let navigated = Promise.withResolvers();
  const { electron, app, windows, handlers } = installNativeElectron({
    directory,
    app: {
      whenReady: () => ready.promise,
      getAppPath: () => fileURLToPath(new URL('.', import.meta.url)),
    },
    fetch: async (url, options) => {
      record(url, options);
      if (gatewayError && String(url).startsWith(SAVED)) return new Response('Bad Gateway', { status: gatewayError });
      if (String(url).endsWith('/api/version')) {
        return Response.json({
          status: 'ok',
          openchamberVersion: '2.7.2',
          compatibility: { apiVersion: 1, minClientApiVersion: 1, capabilities: ['api.runtime-url.v1'] },
        });
      }
      return Response.json({ status: 'ok', ...(String(url).startsWith(SAVED) && { serverId: answering }) });
    },
    onNavigate(window, url) {
      // Not the splash: a test goes on only once a page of the app is loading.
      if (url.startsWith(PAGE) || url.startsWith('http://127.0.0.1:5173')) navigated.resolve(window);
    },
  });
  // The background notification stream goes through the window's own session.
  electron.session.defaultSession.fetch = async (url, options) => {
    record(url, options);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"type":"openchamber:notification-stream-ready"}\n\n'));
        options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once: true });
      },
    }), { headers: { 'content-type': 'text/event-stream' } });
  };

  await import('./main.mjs');
  ready.resolve();
  const first = await navigated.promise;
  await new Promise((resolve) => setImmediate(resolve));

  const invoke = (window, command, args = {}) => handlers.get('openchamber:invoke')({ sender: window.webContents }, command, args);
  // What a page reads when it loads or reloads.
  const readRuntime = (window) => {
    const event = { sender: window.webContents, senderFrame: { parent: null, origin: 'openchamber-ui://app' } };
    electron.ipcMain.emit('openchamber:read-runtime-config', event);
    return event.returnValue;
  };
  // What the preload of a new window exposes.
  const launchArgument = (window, name) => window.options.webPreferences.additionalArguments
    .find((argument) => argument.startsWith(`--openchamber-${name}=`))?.split('=')[1] ?? '';
  const launchToken = (window) => launchArgument(window, 'client-token');
  const streamRequests = () => sent.filter(({ url }) => url === `${SAVED}/api/notifications/stream`);
  // The page switched itself to the direct address of the saved computer.
  const reportDirect = (window) => invoke(window, 'desktop_set_window_runtime_key', { runtimeKey: 'host:saved', privateRelay: false });
  // The window loads the local page, which reaches the computer only after its own identity probe.
  const assertPageChoosesTransport = (window) => {
    assert.equal(launchArgument(window, 'relay-host-id'), 'saved');
    assert.equal(launchArgument(window, 'api-base-url'), '');
    const runtime = readRuntime(window);
    assert.equal(runtime.relayHostId, 'saved');
    assert.equal(runtime.apiBaseUrl, '');
    assert.equal(runtime.clientToken, '');
    assert.deepEqual(runtime.requestHeaders, {});
  };
  const close = async (window) => {
    const closed = new Promise((resolve) => window.once('closed', resolve));
    window.emit('close', { preventDefault() {} });
    await closed;
  };
  const activate = () => Promise.all(app.listeners('activate').map((listener) => listener()));
  const openLink = (url) => app.emit('open-url', { preventDefault() {} }, url);
  const nextNotice = (window) => new Promise((resolve) => {
    window.webContents.send = (_channel, payload) => {
      if (payload.event === 'openchamber:host-actions-ready') resolve();
    };
  });
  const assertOnThisComputer = (window) => {
    const runtime = readRuntime(window);
    assert.equal(runtime.clientToken, 'local-token');
    assert.equal(runtime.apiBaseUrl, LOCAL);
    assert.deepEqual(runtime.requestHeaders, {});
  };
  const switchTo = async (hostId) => {
    navigated = Promise.withResolvers();
    openLink(`openchamber://host/${hostId}`);
    await navigated.promise;
    await new Promise((resolve) => setImmediate(resolve));
  };
  const switchToSaved = async () => {
    await switchTo('saved');
    await invoke(first, 'desktop_set_window_runtime_key', { runtimeKey: 'host:saved' });
    assert.equal(readRuntime(first).clientToken, 'saved-token');
  };

  if (!startsOnSaved) {
    process.env.OPENCHAMBER_ELECTRON_USE_BUNDLED_UI = '1';
    await switchTo('local');
  }

  if (scenario === 'reopen-same') {
    await switchToSaved();
    first.url = `${PAGE}?session=ses_1`;
    await close(first);
    await Promise.all([activate(), activate()]);
    assert.equal(windows.length, 2, 'two activations open one window');
    const reopened = windows[1];
    assert.equal(reopened.url, `${PAGE}?session=ses_1`);
    assert.equal(launchToken(reopened), 'saved-token');
    assert.equal(readRuntime(reopened).clientToken, 'saved-token');
    assert.equal(readRuntime(reopened).runtimeKey, 'host:saved');
    assert.deepEqual(await invoke(reopened, 'desktop_take_pending_host_actions'), []);
  } else if (scenario === 'reopen-other') {
    await switchToSaved();
    first.url = `${PAGE}?session=ses_1`;
    await close(first);
    answering = 'server-other';
    sent.length = 0;
    await Promise.all([activate(), activate()]);
    assert.equal(windows.length, 2, 'two activations open one window');
    const reopened = windows[1];
    assert.equal(reopened.url, PAGE);
    assert.equal(launchToken(reopened), 'local-token');
    assertOnThisComputer(reopened);
    // The page may not move on to a paired default computer, nor show how the refused one started.
    assert.equal(launchArgument(reopened, 'explicit-runtime'), '1');
    assert.equal(readRuntime(reopened).explicitRuntime, true);
    assert.equal(readRuntime(reopened).runtimeKey, 'local');
    assert.deepEqual(JSON.parse(launchArgument(reopened, 'boot-outcome')), { target: 'local', status: 'ok', localAvailable: true });
    assert.deepEqual(signInsSent(), []);
    assert.deepEqual(await invoke(reopened, 'desktop_take_pending_host_actions'), [{ type: 'other-machine' }]);
    // The refused computer is not asked again: the next reopen is simply this one.
    await close(reopened);
    sent.length = 0;
    await activate();
    assertOnThisComputer(windows[2]);
    assert.deepEqual(sent.filter(({ url }) => url.startsWith(SAVED)), []);
  } else if (scenario === 'link-other') {
    answering = 'server-other';
    const notice = nextNotice(first);
    openLink('openchamber://host/saved');
    await notice;
    assert.equal(windows.length, 1);
    assertOnThisComputer(first);
    assert.deepEqual(signInsSent(), []);
    assert.deepEqual(await invoke(first, 'desktop_take_pending_host_actions'), [{ type: 'other-machine' }]);
  } else if (scenario === 'paired-reopen-same') {
    await reportDirect(first);
    first.url = `${PAGE}?session=ses_1`;
    await close(first);
    assert.equal(streamRequests()[0]?.headers.get('authorization'), 'Bearer saved-token');
    await activate();
    const reopened = windows[1];
    assert.equal(reopened.url, `${PAGE}?session=ses_1`);
    assertPageChoosesTransport(reopened);
    assert.equal(readRuntime(reopened).runtimeKey, 'host:saved');
    assert.deepEqual(await invoke(reopened, 'desktop_take_pending_host_actions'), []);
  } else if (scenario === 'paired-reopen-other') {
    await reportDirect(first);
    // A page the computer's own server served: the session moves to the local page.
    first.url = `${SAVED}/?session=ses_1`;
    await close(first);
    answering = 'server-other';
    sent.length = 0;
    await activate();
    const reopened = windows[1];
    assert.equal(reopened.url, `${PAGE}?session=ses_1`);
    assertPageChoosesTransport(reopened);
    assert.equal(readRuntime(reopened).runtimeKey, 'host:saved');
    assert.deepEqual(signInsSent(), []);
    // A reload after the page switched to the direct address chooses again.
    await reportDirect(reopened);
    assert.equal(readRuntime(reopened).relayHostId, 'saved');
    assert.equal(readRuntime(reopened).clientToken, '');
  } else if (scenario === 'paired-stream-other') {
    answering = 'server-other';
    await reportDirect(first);
    // Closing waits for the notification stream to have decided.
    await close(first);
    assert.deepEqual(streamRequests(), []);
    assert.deepEqual(signInsSent(), []);
  } else if (scenario === 'paired-new-window') {
    await invoke(first, 'desktop_new_window');
    assert.equal(windows.length, 2);
    assertPageChoosesTransport(windows[1]);
    assert.deepEqual(signInsSent(), []);
  } else if (scenario === 'gateway-window') {
    await switchToSaved();
    await close(first);
    gatewayError = 502;
    await activate();
    assert.equal(launchToken(windows[1]), 'saved-token');
    assert.equal(readRuntime(windows[1]).apiBaseUrl.replace(/\/$/, ''), SAVED);
    assert.equal(await invoke(windows[1], 'desktop_new_window_for_host', { hostId: 'saved' }), null);
    assert.equal(launchToken(windows[2]), 'saved-token');
    assert.deepEqual(await invoke(windows[1], 'desktop_take_pending_host_actions'), []);
  } else if (scenario === 'gateway-stream') {
    gatewayError = 503;
    await reportDirect(first);
    await close(first);
    assert.deepEqual(streamRequests(), []);
    assert.deepEqual(signInsSent(), []);
  } else {
    assert.equal(readRuntime(first).apiBaseUrl.replace(/\/$/, ''), SAVED);
    assert.equal(readRuntime(first).clientToken, '');
    // The page reports the saved computer it was started for.
    await invoke(first, 'desktop_set_window_runtime_key', { runtimeKey: 'host:saved' });
    const reloaded = readRuntime(first);
    // Closing waits for the notification stream to have decided.
    await close(first);
    assert.deepEqual(signInsSent(), []);
    assert.equal(reloaded.clientToken, '');
    assert.deepEqual(reloaded.requestHeaders, {});
  }
  process.exit(0);
}
