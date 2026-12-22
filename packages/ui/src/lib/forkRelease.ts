export const FORK_RELEASES_URL = 'https://github.com/NoxLoveYa/opencode-gui/releases';

const FORK_SUFFIX = /-fork\.\d+$/;

export const isForkVersion = (version: string | null | undefined): boolean => FORK_SUFFIX.test(version ?? '');

export const upstreamVersion = (version: string): string => version.replace(FORK_SUFFIX, '');
