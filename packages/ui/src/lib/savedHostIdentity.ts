type SavedHostIdentity = {
  id: string;
  url: string;
  apiUrl?: string | undefined;
  serverId?: string | undefined;
  relay?: { serverId?: string | undefined } | undefined;
};

const addressOf = (value: string): string | null => {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};

export class OtherMachineError extends Error {
  constructor() {
    super('other-machine');
  }
}

export const savedIdentityOf = (host: SavedHostIdentity): string | undefined => host.relay?.serverId || host.serverId || undefined;

export const expectedServerIds = (
  hosts: readonly SavedHostIdentity[],
  { runtimeKey, url }: { runtimeKey: string; url: string },
): string[] => {
  const own = hosts.find((host) => runtimeKey === `host:${host.id}`);
  const address = addressOf(url);
  const candidates = own ? [own] : hosts.filter((host) => address !== null && addressOf(host.apiUrl || host.url) === address);
  return [...new Set(candidates.map(savedIdentityOf).filter((id): id is string => id !== undefined))];
};
