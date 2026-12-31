
import { parsePairingConnectionPayload, type PairingConnectionPayload } from '@/lib/connectionPayload';
import { z } from 'zod';
import { invokeDesktop, isDesktopShell } from '@/lib/desktop';
import { runtimeKeyForDesktopHost } from '@/lib/desktopCurrentHost';
import { machineRefusalCodeSchema, type AccountMachine, type MachineConnectOutcome, type MachineGrant } from '@/lib/account/machines';
import { desktopHostsGet, desktopHostsSet, getDesktopHostApiUrl, importDesktopHostFromAccount, importDesktopHostPairing, normalizeHostUrl, type DesktopHost, type DesktopHostImport } from '@/lib/desktopHosts';
import { restoreDesktopRelayRuntime } from '@/lib/desktopRelayRestore';
import { mustWithholdSignIn } from '@/lib/savedHostProbe';
import { OtherMachineError } from '@/lib/savedHostIdentity';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';
import { SERVER_REDIRECT } from '@/lib/redirectRefusal';
import type { I18nKey } from '@/lib/i18n';

export { OtherMachineError };

const pendingHostActionsSchema = z.array(z.discriminatedUnion('type', [
  z.object({ type: z.literal('pairing'), link: z.string().min(1) }),
  z.object({ type: z.literal('host'), hostId: z.string().min(1) }),
  z.object({ type: z.literal('other-machine') }),
]));

const takePendingDesktopHostActions = async (): Promise<z.infer<typeof pendingHostActionsSchema>> => {
  if (!isDesktopShell()) return [];
  try {
    const parsed = pendingHostActionsSchema.safeParse(await invokeDesktop('desktop_take_pending_host_actions'));
    return parsed.success ? parsed.data : [];
  } catch (error) {
    console.warn('Failed to read pending host actions', error);
    return [];
  }
};

type HostActionFailure = 'invalid-link' | 'unreachable' | 'redirected' | 'other-machine' | 'failed';

export const hostActionFailureKey = {
  'invalid-link': 'settings.remoteInstances.direct.error.invalidConnectLink',
  unreachable: 'mobile.connect.error.unreachable',
  redirected: 'connection.redirect.refused',
  'other-machine': 'connection.identity.switchBlocked',
  failed: 'onboarding.remoteConnection.errors.failedToSaveConnection',
} as const satisfies Record<HostActionFailure, I18nKey>;

const failureOf = (message: string): HostActionFailure => {
  if (message === 'invalid-connect-link') return 'invalid-link';
  if (message === 'pairing-redeem-failed') return 'unreachable';
  if (message === SERVER_REDIRECT) return 'redirected';
  if (message === 'other-machine') return 'other-machine';
  return 'failed';
};

export const activateDesktopHost = async (hostId: string, options?: { reconnectActive?: boolean }): Promise<void> => {
  const host = (await desktopHostsGet()).hosts.find((entry) => entry.id === hostId);
  if (!host) throw new Error('host-not-found');
  if (host.relay) {
    await restoreDesktopRelayRuntime(host.id, options);
    return;
  }
  const apiBaseUrl = normalizeHostUrl(getDesktopHostApiUrl(host));
  if (!apiBaseUrl) throw new Error('host-not-found');
  if (await mustWithholdSignIn(host, apiBaseUrl)) throw new OtherMachineError();
  switchRuntimeEndpoint({
    apiBaseUrl,
    clientToken: host.clientToken || null,
    requestHeaders: host.requestHeaders || null,
    runtimeKey: runtimeKeyForDesktopHost(host),
    sshForwarded: host.sshForwarded === true,
  });
};

const importAndActivate = async (importHost: (hosts: DesktopHost[]) => Promise<DesktopHostImport>): Promise<void> => {
  const config = await desktopHostsGet();
  const imported = await importHost(config.hosts);
  await desktopHostsSet({
    hosts: imported.hosts,
    defaultHostId: config.defaultHostId || imported.hostId,
    initialHostChoiceCompleted: true,
  });
  await activateDesktopHost(imported.hostId, { reconnectActive: true });
};

type ConfirmLink = (payload: PairingConnectionPayload) => Promise<string[] | null>;

const pairAndActivate = async (link: string, confirmLink: ConfirmLink): Promise<void> => {
  const payload = parsePairingConnectionPayload(link);
  const confirmedAddresses = payload ? await confirmLink(payload) : [];
  if (!confirmedAddresses) return;
  await importAndActivate((hosts) => importDesktopHostPairing(link, hosts, undefined, undefined, confirmedAddresses));
};

export const connectDesktopAccountMachine = async (machine: AccountMachine, granted: MachineGrant): Promise<MachineConnectOutcome> => {
  try {
    await importAndActivate((hosts) => importDesktopHostFromAccount(machine, granted, hosts));
    return 'connected';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('[desktop] account machine connect failed', message);
    const refusal = machineRefusalCodeSchema.safeParse(message);
    if (refusal.success) return refusal.data;
    return message === 'account-grant-rejected' ? 'rejected' : 'unreachable';
  }
};

export const runPendingDesktopHostActions = async (
  onFailure: (failure: HostActionFailure) => void,
  confirmLink: ConfirmLink,
): Promise<void> => {
  const actions = await takePendingDesktopHostActions();
  for (const action of actions) {
    try {
      if (action.type === 'other-machine') onFailure('other-machine');
      else if (action.type === 'pairing') await pairAndActivate(action.link, confirmLink);
      else await activateDesktopHost(action.hostId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn('[desktop] host action failed', action.type, message);
      onFailure(failureOf(message));
    }
  }
};
