const REQUEST_TIMEOUT_MS = 10_000;

const endpointBeneath = (baseUrl, route) => {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${route}`;
  url.search = '';
  url.hash = '';
  return url.toString();
};

const isRedirect = (response) => response.type === 'opaqueredirect'
  || (response.status >= 300 && response.status < 400 && response.status !== 304);

const cookieHeaderOf = (response) => response.headers.getSetCookie()
  .map((cookie) => cookie.split(';')[0].trim())
  .filter(Boolean)
  .join('; ');

export const issueClientTokenByPassword = async ({ baseUrl, password, loginFields, tokenFields, requestHeaders = {}, fetchImpl = globalThis.fetch }) => {
  const post = (route, body, headers = {}) => fetchImpl(endpointBeneath(baseUrl, route), {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { ...requestHeaders, Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const failure = (step, response) => ({ ok: false, step, status: response.status, redirected: isRedirect(response) });

  const login = await post('/auth/session', { ...loginFields, password, issueClientToken: true });
  if (!login.ok) return failure('login', login);
  const loginPayload = await login.json().catch(() => null);
  if (typeof loginPayload?.clientToken === 'string' && loginPayload.clientToken.trim()) {
    return { ok: true, token: loginPayload.clientToken.trim(), serverId: loginPayload.serverId };
  }

  const cookie = cookieHeaderOf(login);
  if (!cookie) return { ok: false, step: 'cookie', status: 401 };
  const issued = await post('/api/client-auth/clients', tokenFields, { Cookie: cookie });
  if (!issued.ok) return failure('token', issued);
  const tokenPayload = await issued.json().catch(() => null);
  const token = typeof tokenPayload?.token === 'string' ? tokenPayload.token.trim() : '';
  return token ? { ok: true, token, serverId: tokenPayload.serverId } : { ok: false, step: 'token', status: 500 };
};
