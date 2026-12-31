import type { HostProbeResult } from '@/lib/desktopHosts';

export type HostDisplayStatus = HostProbeResult['status'] | 'checking' | null;

export const statusDotClass = (status: HostDisplayStatus): string => {
  if (status === 'ok') return 'bg-status-success';
  if (status === 'auth') return 'bg-status-warning';
  if (status === 'update-recommended') return 'bg-status-warning';
  if (status === 'incompatible') return 'bg-status-error';
  if (status === 'wrong-service' || status === 'other-machine') return 'bg-status-error';
  if (status === 'unreachable') return 'bg-status-error';
  if (status === 'relay-limit') return 'bg-status-error';
  if (status === 'checking') return 'bg-status-info';
  return 'bg-muted-foreground/40';
};

export const statusTextClass = (status: HostDisplayStatus): string => {
  if (status === 'ok') return 'text-[var(--success-text)]';
  if (status === 'auth' || status === 'update-recommended') return 'text-[var(--warning-text)]';
  if (status === 'incompatible' || status === 'wrong-service' || status === 'other-machine' || status === 'unreachable' || status === 'relay-limit') return 'text-[var(--error-text)]';
  return 'text-muted-foreground';
};

export const isBlockedHostStatus = (status: HostDisplayStatus): boolean =>
  status === 'unreachable' || status === 'wrong-service' || status === 'other-machine' || status === 'incompatible' || status === 'relay-limit';

export const statusLabelKey = (status: HostDisplayStatus):
  | 'desktopHostSwitcher.status.connected'
  | 'desktopHostSwitcher.status.authRequired'
  | 'desktopHostSwitcher.status.checking'
  | 'desktopHostSwitcher.status.updateRecommended'
  | 'desktopHostSwitcher.status.incompatible'
  | 'desktopHostSwitcher.status.wrongService'
  | 'connection.identity.status'
  | 'desktopHostSwitcher.status.unreachable'
  | 'desktopHostSwitcher.status.relayLimit'
  | 'desktopHostSwitcher.status.unknown' => {
  if (status === 'ok') return 'desktopHostSwitcher.status.connected';
  if (status === 'auth') return 'desktopHostSwitcher.status.authRequired';
  if (status === 'checking') return 'desktopHostSwitcher.status.checking';
  if (status === 'update-recommended') return 'desktopHostSwitcher.status.updateRecommended';
  if (status === 'incompatible') return 'desktopHostSwitcher.status.incompatible';
  if (status === 'wrong-service') return 'desktopHostSwitcher.status.wrongService';
  if (status === 'other-machine') return 'connection.identity.status';
  if (status === 'unreachable') return 'desktopHostSwitcher.status.unreachable';
  if (status === 'relay-limit') return 'desktopHostSwitcher.status.relayLimit';
  return 'desktopHostSwitcher.status.unknown';
};
