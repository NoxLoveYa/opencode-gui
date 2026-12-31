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
    desktopDefaultHostId: scenario === 'startup-other' ? 'saved' : 'local',
    desktopHosts: [{
      id: 'saved', label: 'Saved', url: SAVED, apiUrl: SAVED, serverId: 'server-saved',
      clientToken: 'saved-token', requestHeaders: { 'X-Saved': 'saved-secret' },
    }],
  }));

  // Which computer answers at the saved address. It can change while the app runs.
  let answering = scenario === 'startup-other' ? 'server-other' : 'server-saved';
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
  const launchToken = (window) => window.options.webPreferences.additionalArguments
    .find((argument) => argument.startsWith('--openchamber-client-token='))?.split('=')[1] ?? '';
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
