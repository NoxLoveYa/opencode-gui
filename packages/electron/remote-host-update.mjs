import { z } from 'zod';
import { savedIdentityOf } from '../ui/src/lib/savedHostIdentity.ts';
import { normalizeHostUrl, sanitizeClientTokenForStorage } from './desktop-hosts-storage.mjs';
import { sanitizeRuntimeRequestHeaders } from './runtime-request-headers.mjs';

const REQUEST_TIMEOUT_MS = 30_000;

const startedResponse = z.object({ success: z.literal(true) });
const refusedResponse = z.object({ error: z.string().trim().min(1) });

const buildEndpointUrl = (url, route) => {
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    parsed.pathname = `${parsed.pathname.replace(/\/$/, '')}${route}`;
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
};

export const requestSavedHostUpdate = async ({ hosts, hostId, chromiumFetch }) => {
  const host = (hosts || []).find((entry) => entry?.id === hostId);
  const url = normalizeHostUrl(host?.apiUrl || host?.url || '');
  if (!host || !url) return { status: 'failed', error: null };
  return requestRemoteHostUpdate({
    url,
    clientToken: sanitizeClientTokenForStorage(host.clientToken) || '',
    expectedServerId: savedIdentityOf(host) || '',
    requestHeaders: host.requestHeaders || {},
    chromiumFetch,
  });
};

export const requestRemoteHostUpdate = async ({
  url,
  clientToken = '',
  requestHeaders = {},
  expectedServerId = '',
  chromiumFetch,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) => {
  const updateUrl = buildEndpointUrl(url, '/api/openchamber/update-install');
  if (!updateUrl) return { status: 'failed', error: null };

  const headers = {
    ...sanitizeRuntimeRequestHeaders(requestHeaders),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (expectedServerId) {
      const health = await chromiumFetch(buildEndpointUrl(url, '/health'), { headers: { ...headers }, signal: controller.signal, redirect: 'manual' });
      const answering = health.ok ? (await health.json().catch(() => null))?.serverId : undefined;
      if (answering !== expectedServerId) return { status: 'auth' };
    }
    const token = String(clientToken || '').trim();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await chromiumFetch(updateUrl, {
      method: 'POST',
      headers,
      body: '{}',
      signal: controller.signal,
      redirect: 'manual',
    });
    if (response.status === 401 || response.status === 403) return { status: 'auth' };
    const payload = await response.json().catch(() => null);
    if (response.ok) {
      return startedResponse.safeParse(payload).success
        ? { status: 'started' }
        : { status: 'failed', error: null };
    }
    const refused = refusedResponse.safeParse(payload);
    return { status: 'failed', error: refused.success ? refused.data.error : null };
  } catch {
    return { status: 'failed', error: null };
  } finally {
    clearTimeout(timer);
  }
};
