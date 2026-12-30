import type { I18nKey } from '@/lib/i18n';
import { isRedirectResponse } from '@/lib/redirectRefusal';
import type { RelayTunnelClient } from '@/lib/relay/tunnel-client';

import { RELAY_CONNECT_TIMEOUT_MS, requestWithTimeout } from './mobileConnectionRequests';
import { fetchThroughRelayOnce } from './mobileRelayFetch';
import { mobileHeadersForUrl, type MobileRequestHeaders } from './mobileRequestHeaders';

export const establishFailureKey = (failure: 'relay-limit' | 'redirected' | null): I18nKey => {
  if (failure === 'redirected') return 'connection.redirect.refused';
  return failure === 'relay-limit' ? 'mobile.connect.error.relayLimit' : 'mobile.connect.error.unreachable';
};

export const passwordFailureKey = (response: { status: number; type?: ResponseType } | null): I18nKey =>
  response && isRedirectResponse(response) ? 'connection.redirect.refused' : 'mobile.connect.error.passwordFailed';

type PasswordTransport = { kind: 'direct'; url: string } | { kind: 'relay'; tunnel: RelayTunnelClient };

export const requestPasswordLogin = async (
  transport: PasswordTransport,
  requestHeaders: MobileRequestHeaders | undefined,
  body: Record<string, string | boolean | undefined>,
) => {
  const headers: Record<string, string> = {};
  if (transport.kind === 'direct') Object.assign(headers, mobileHeadersForUrl(transport.url, requestHeaders));
  headers['Content-Type'] = 'application/json';
  headers.Accept = 'application/json';
  const init = { method: 'POST', credentials: 'include' as const, headers, redirect: 'manual' as const, body: JSON.stringify(body) };
  return transport.kind === 'relay'
    ? fetchThroughRelayOnce(transport.tunnel, '/auth/session', init, RELAY_CONNECT_TIMEOUT_MS)
    : { response: await requestWithTimeout(`${transport.url}/auth/session`, init), failure: null };
};
