export const resolveUpdaterChannel = ({ platform, architecture }) => {
  if (platform === 'win32' && architecture === 'arm64') return 'latest-arm64';
  if (platform === 'darwin' && architecture === 'arm64') return 'signed';
  return null;
};
