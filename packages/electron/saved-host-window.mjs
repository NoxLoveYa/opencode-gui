import { savedIdentityOf } from '../ui/src/lib/savedHostIdentity.ts';
import { normalizeHostUrl } from './desktop-hosts-storage.mjs';
import { resolveHostEntryForRuntimeKey } from './notification-host-routing.mjs';
import { sanitizeRuntimeRequestHeaders } from './runtime-request-headers.mjs';

const CONFIRM_TIMEOUT_MS = 2_000;

export const createSignInRefusal = ({ probe, log, queueHostAction }) => {
  const refusedSignIns = new Set();
  const signInAt = (address, token) => `${normalizeHostUrl(address)}\n${token || ''}`;

  const refuseSignIn = async (host, { notify = true, confirmedOnly = false } = {}) => {
    const serverId = savedIdentityOf(host);
    const headers = host.requestHeaders || {};
    if (!serverId || host.relay || !(host.clientToken || Object.keys(headers).length > 0)) return false;
    const address = host.apiUrl || host.url;
    const answer = await probe(address, CONFIRM_TIMEOUT_MS, host.clientToken || '', headers, serverId);
    if (answer.status === 'unreachable' || answer.gatewayError) return confirmedOnly;
    if (answer.status !== 'wrong-service') {
      refusedSignIns.delete(signInAt(address, host.clientToken));
      return false;
    }
    refusedSignIns.add(signInAt(address, host.clientToken));
    log.warn('[electron] the saved address answers as another computer; its sign-in was not used', { id: host.id });
    if (notify) queueHostAction({ type: 'other-machine' });
    return true;
  };

  refuseSignIn.forRuntime = async (runtime, runtimeKey, context, options) => {
    const host = resolveHostEntryForRuntimeKey(runtimeKey, context);
    if (!host) return false;
    return refuseSignIn({ ...host, relay: undefined, serverId: savedIdentityOf(host), apiUrl: runtime.apiBaseUrl, clientToken: runtime.clientToken, requestHeaders: runtime.requestHeaders }, options);
  };
  refuseSignIn.remember = (address, token) => refusedSignIns.add(signInAt(address, token));
  refuseSignIn.withhold = (runtime) => (runtime && refusedSignIns.has(signInAt(runtime.apiBaseUrl, runtime.clientToken))
    ? { ...runtime, clientToken: '', requestHeaders: {} }
    : runtime);
  return refuseSignIn;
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
