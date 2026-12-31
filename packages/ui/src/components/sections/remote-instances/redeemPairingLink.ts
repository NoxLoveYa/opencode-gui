import { linkedServerId, type PairingConnectionPayload } from '@/lib/connectionPayload';
import { normalizeHostUrl, sendPairingSecret, type DesktopHostRelay } from '@/lib/desktopHosts';
import type { I18nContextValue } from '@/lib/i18n/react-context';
import { readPairingResponse } from '@/lib/pairingResponse';
import { ServerRedirectError } from '@/lib/redirectRefusal';
import { createRelayTunnelClient } from '@/lib/relay/tunnel-client';

type RedeemedPairing =
  | { kind: 'direct'; url: string; token: string; serverId?: string }
  | { kind: 'relay'; relay: DesktopHostRelay; token: string; serverId?: string };

export const pairedRelayOf = (payload: PairingConnectionPayload, redeemed: RedeemedPairing): DesktopHostRelay | undefined => {
  if (redeemed.kind === 'relay') return redeemed.relay;
  const candidate = payload.candidates.find((entry) => entry.type === 'relay');
  return candidate?.type === 'relay'
    ? { relayUrl: candidate.relayUrl, serverId: candidate.serverId, hostEncPubJwk: candidate.hostEncPubJwk }
    : undefined;
};

/** Redeems a connect link over its routes, direct ones first. A failure is the text to show for it. */
export const redeemPairingLink = async (
  payload: PairingConnectionPayload,
  redeemInit: RequestInit,
  t: I18nContextValue['t'],
  confirmedAddresses: readonly string[],
): Promise<{ redeemed: RedeemedPairing } | { error: string }> => {
  let pairingError: string | null = null;
  let redirected = false;
  const redeemedFrom = async (response: Response, serverId?: string) => {
    const result = await readPairingResponse(response, serverId);
    switch (result.kind) {
      case 'success':
        return result;
      case 'rejected':
        pairingError = t('desktopHostSwitcher.error.pairingRejected');
        break;
      case 'http-error':
        pairingError ??= t('desktopHostSwitcher.error.pairingFailed', { status: result.status });
        break;
      case 'server-mismatch':
        pairingError = t('settings.machines.error.server_mismatch');
        break;
      case 'invalid-response':
        pairingError ??= t('desktopHostSwitcher.error.pairingInvalidResponse');
        break;
    }
    return null;
  };

  const ordered = [...payload.candidates].sort(
    (a, b) => (a.type === 'relay' ? 1 : 0) - (b.type === 'relay' ? 1 : 0),
  );

  for (const candidate of ordered) {
    if (candidate.type === 'relay') {
      const tunnel = createRelayTunnelClient({
        relayUrl: candidate.relayUrl,
        serverId: candidate.serverId,
        hostEncPubJwk: candidate.hostEncPubJwk,
        ...(candidate.grant ? { grant: candidate.grant } : {}),
      });
      try {
        const response = await tunnel.fetch('/api/client-auth/pairing/redeem', { ...redeemInit, signal: AbortSignal.timeout(15_000) });
        const answer = await redeemedFrom(response);
        if (answer) {
          return {
            redeemed: {
              kind: 'relay',
              relay: { relayUrl: candidate.relayUrl, serverId: candidate.serverId, hostEncPubJwk: candidate.hostEncPubJwk },
              token: answer.token,
            },
          };
        }
      } catch {
        // Relay unreachable / handshake failed — try the next candidate.
      } finally {
        tunnel.close();
      }
      continue;
    }
    const url = normalizeHostUrl(candidate.url);
    if (!url) continue;
    try {
      const serverId = linkedServerId(payload);
      const response = await sendPairingSecret(url, '/api/client-auth/pairing/redeem', redeemInit, { serverId, requestHeaders: payload.headers, confirmedAddresses });
      if (!response) {
        pairingError = t('settings.machines.error.server_mismatch');
        continue;
      }
      const answer = await redeemedFrom(response, serverId);
      if (answer) return { redeemed: { kind: 'direct', url, token: answer.token, serverId: answer.serverId } };
    } catch (error) {
      redirected ||= error instanceof ServerRedirectError;
    }
  }

  return { error: redirected ? t('connection.redirect.refused') : pairingError || t('mobile.connect.error.unreachable') };
};
