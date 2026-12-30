import { expect, test } from 'bun:test';
import { resetAllAuth } from './passkeys';
import { configureRuntimeUrlResolver, getRuntimeUrlResolver, setRuntimeUrlResolver } from './runtime-url';
import { serveTestHttp } from './test-http-server';

for (const to of ['the same host', 'another host']) {
  test(`a passkey request is not sent on by a redirect to ${to}, and says why`, async () => {
    const followed: string[] = [];
    const other = await serveTestHttp((request, response) => {
      followed.push(request.url ?? '');
      response.end('{}');
    });
    const source = await serveTestHttp((request, response) => {
      if (request.url === '/moved') followed.push(request.url);
      response.writeHead(307, { Location: to === 'the same host' ? '/moved' : new URL('/moved', other.url).toString() });
      response.end();
    });
    const previous = getRuntimeUrlResolver();
    try {
      configureRuntimeUrlResolver({ apiBaseUrl: source.url.toString() });
      await expect(resetAllAuth()).rejects.toThrow('This address redirects');
      expect(followed).toEqual([]);
    } finally {
      setRuntimeUrlResolver(previous);
      source.close();
      other.close();
    }
  });
}
