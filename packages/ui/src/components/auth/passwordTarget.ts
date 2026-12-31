import { isDesktopShell } from '@/lib/desktop';
import { desktopHostsGet, serverIdAt } from '@/lib/desktopHosts';
import { isRelayModeActive } from '@/lib/relay/runtime-tunnel';
import { expectedServerIds } from '@/lib/savedHostIdentity';
import type { RuntimeIdentity } from './sessionAuthGateState';

const HEALTH_TIMEOUT_MS = 5_000;

export type PasswordTarget = 'intended' | 'other-machine' | 'unverified';

export const checkPasswordTarget = async (runtime: RuntimeIdentity, requestHeaders: Record<string, string>): Promise<PasswordTarget> => {
  if (!isDesktopShell() || isRelayModeActive()) return 'intended';
  const config = await desktopHostsGet().catch(() => null);
  if (!config) return 'unverified';
  const url = runtime.apiBaseUrl || window.location.origin;
  const expected = expectedServerIds(config.hosts, { runtimeKey: runtime.runtimeKey, url });
  if (expected.length === 0) return 'intended';
  const answering = await serverIdAt(url, requestHeaders, HEALTH_TIMEOUT_MS);
  if (!answering) return 'unverified';
  return expected.includes(answering) ? 'intended' : 'other-machine';
};
