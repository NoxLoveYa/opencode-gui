import { savedIdentityOf } from '../ui/src/lib/savedHostIdentity.ts';
import { normalizeHostUrl } from './desktop-hosts-storage.mjs';
import { sanitizeRuntimeRequestHeaders } from './runtime-request-headers.mjs';

const CONFIRM_TIMEOUT_MS = 2_000;

export const createSignInRefusal = ({ probe, log, queueHostAction }) => async (host, { notify = true } = {}) => {
  const serverId = savedIdentityOf(host);
  const headers = host.requestHeaders || {};
  if (!serverId || host.relay || !(host.clientToken || Object.keys(headers).length > 0)) return false;
  const answer = await probe(host.apiUrl || host.url, CONFIRM_TIMEOUT_MS, host.clientToken || '', headers, serverId);
  if (answer.status !== 'wrong-service') return false;
  log.warn('[electron] the saved address answers as another computer; its sign-in was not used', { id: host.id });
  if (notify) queueHostAction({ type: 'other-machine' });
  return true;
};

export const hostWindowTarget = (host, { packagedUiUrl, localUiUrl }) => {
  const credentials = { clientToken: host.clientToken || '', requestHeaders: sanitizeRuntimeRequestHeaders(host.requestHeaders || {}) };
  if (host.relay) {
    return { windowUrl: packagedUiUrl || localUiUrl, runtimeConfig: { apiBaseUrl: '', ...credentials, relayHostId: host.id } };
  }
  const targetUrl = normalizeHostUrl(host.apiUrl || host.url);
  if (!targetUrl) throw new Error('Invalid URL');
  return { windowUrl: packagedUiUrl || targetUrl, runtimeConfig: { apiBaseUrl: targetUrl, ...credentials } };
};
