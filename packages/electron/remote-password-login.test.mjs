import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { issueClientTokenByPassword } from './remote-password-login.mjs';

const serve = async (t, handler) => {
  const seen = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    seen.push({ path: request.url, cookie: request.headers.cookie, body });
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
};

const json = (response, payload, headers = {}) => {
  response.writeHead(200, { 'Content-Type': 'application/json', ...headers });
  response.end(JSON.stringify(payload));
};

const redirect = (response, location) => {
  response.writeHead(307, { Location: location });
  response.end();
};

const signIn = (baseUrl) => issueClientTokenByPassword({ baseUrl, password: 'fake-password', loginFields: {}, tokenFields: { label: 'test' } });

test('signs in beneath the path prefix, also when the token needs the session cookie', async (t) => {
  const server = await serve(t, (request, response) => (request.url === '/chamber/auth/session'
    ? json(response, {}, { 'Set-Cookie': 'session=fake; Path=/; HttpOnly' })
    : json(response, { token: 'issued-token', serverId: 'studio' })));

  assert.deepEqual(await signIn(`${server.url}/chamber/`), { ok: true, token: 'issued-token', serverId: 'studio' });
  assert.deepEqual(server.seen.map(({ path, cookie }) => [path, cookie]), [
    ['/chamber/auth/session', undefined],
    ['/chamber/api/client-auth/clients', 'session=fake'],
  ]);
});

for (const target of ['the same host', 'another host']) {
  for (const step of ['login', 'token']) {
    test(`does not send the ${step === 'login' ? 'password' : 'cookie'} on a redirect to ${target}`, async (t) => {
      const other = await serve(t, (_request, response) => json(response, { clientToken: 'stolen', token: 'stolen' }));
      const location = target === 'the same host' ? '/moved' : `${other.url}/moved`;
      const redirected = step === 'login' ? '/auth/session' : '/api/client-auth/clients';
      const server = await serve(t, (request, response) => {
        if (request.url === redirected) redirect(response, location);
        else json(response, {}, { 'Set-Cookie': 'session=fake' });
      });

      assert.deepEqual(await signIn(server.url), { ok: false, step, status: 307, redirected: true });
      assert.equal(server.seen.some(({ path }) => path === '/moved'), false);
      assert.deepEqual(other.seen, []);
    });
  }
}

test('a computer other than the saved one never receives the password or a token request', async (t) => {
  const other = await serve(t, (_request, response) => json(response, { serverId: 'other', clientToken: 'stolen' }));
  const attempt = (baseUrl) => issueClientTokenByPassword({ baseUrl, password: 'fake-password', loginFields: {}, tokenFields: {}, expectedServerIds: ['saved'] });

  assert.deepEqual(await attempt(other.url), { ok: false, step: 'identity', status: 409, otherMachine: true });
  assert.deepEqual(other.seen.map(({ path, body }) => [path, body]), [['/health', '']]);

  const moved = await serve(t, (_request, response) => redirect(response, `${other.url}/health`));
  assert.deepEqual(await attempt(moved.url), { ok: false, step: 'health', status: 307, redirected: true });
  assert.deepEqual(moved.seen.map(({ path }) => path), ['/health']);
});
