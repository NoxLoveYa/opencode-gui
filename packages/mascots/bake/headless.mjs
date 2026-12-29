import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'vite';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

const three = () => path.join(path.dirname(createRequire(import.meta.url).resolve('three')), 'three.module.js');

function findBrowser() {
  const cache = process.platform === 'darwin'
    ? path.join(homedir(), 'Library/Caches/ms-playwright')
    : path.join(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright');
  const shipped = existsSync(cache)
    ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse().flatMap((d) => [
      path.join(cache, d, 'chrome-win64/chrome.exe'),
      path.join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    ])
    : [];
  const found = [
    process.env.MASCOT_BROWSER,
    ...shipped,
    path.join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft/Edge/Application/msedge.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((file) => file && existsSync(file));
  if (!found) throw new Error('no Chromium browser found: set MASCOT_BROWSER to one');
  return found;
}

async function stopTree(child) {
  if (child.exitCode !== null || !child.pid) return;
  const gone = once(child, 'exit');
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
  await gone;
}

export async function runInBrowser({ root, alias = [], timeoutMs = 540_000, receive }) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'mascots-'));
  const out = path.join(scratch, 'site');
  let server;
  let browser;
  let timer;
  try {
    await build({
      root,
      configFile: false,
      logLevel: 'warn',
      base: './',
      resolve: { alias: [{ find: /^three$/, replacement: three() }, ...alias] },
      worker: { format: 'es' },
      build: { outDir: out, emptyOutDir: true, minify: false, chunkSizeWarningLimit: 9000, modulePreload: false },
    });
    let done;
    let fail;
    const finished = new Promise((resolve, reject) => {
      done = resolve;
      fail = reject;
    });
    server = createServer((request, response) => {
      const url = new URL(request.url, 'http://local');
      if (request.method === 'POST') {
        const chunks = [];
        request.on('data', (chunk) => chunks.push(chunk));
        request.on('end', async () => {
          const body = Buffer.concat(chunks);
          try {
            if (url.pathname === '/done') done();
            else if (url.pathname === '/fail') fail(new Error(body.toString()));
            else if (url.pathname === '/log') console.log(body.toString());
            else {
              response.end((await receive(url.pathname.slice(1), body)) ?? 'ok');
              return;
            }
            response.end('ok');
          } catch (error) {
            response.statusCode = 500;
            response.end(String(error));
            fail(error);
          }
        });
        return;
      }
      const name = decodeURIComponent(url.pathname).slice(1) || 'index.html';
      const file = path.join(out, name);
      if (!file.startsWith(out + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
        response.statusCode = 404;
        response.end();
        return;
      }
      response.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
      response.end(readFileSync(file));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    browser = spawn(findBrowser(), [
      '--headless=new',
      process.platform === 'darwin' ? '--use-angle=metal' : '--use-angle=d3d11',
      '--ignore-gpu-blocklist',
      '--mute-audio',
      '--no-first-run',
      '--disable-background-timer-throttling',
      '--enable-precise-memory-info',
      '--js-flags=--expose-gc',
      `--user-data-dir=${path.join(scratch, 'profile')}`,
      `http://127.0.0.1:${server.address().port}/index.html`,
    ], { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
    browser.once('exit', (code) => fail(new Error(`the browser left with ${code}`)));
    browser.once('error', fail);
    timer = setTimeout(() => fail(new Error(`nothing came back in ${timeoutMs} ms`)), timeoutMs);
    await finished;
  } finally {
    clearTimeout(timer);
    if (browser) await stopTree(browser);
    server?.close();
    server?.closeAllConnections();
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (error) {
      console.warn(`left behind: ${scratch} (${error.code})`);
    }
  }
}
