import { issueClientTokenByPassword } from './remote-password-login.mjs';

const OTHER_MACHINE_ERROR = 'A different OpenChamber answers than the one this SSH instance reached before, so the UI password was not sent. If you changed the destination or reinstalled that computer, remove this instance and add it again.';

export const assertRemoteIdentity = async (run, port, expectedServerId) => {
  const url = `http://127.0.0.1:${port}/health`;
  const answer = await run(`if command -v curl >/dev/null 2>&1; then curl -sS --max-time 3 ${url} || true; else wget -qO- ${url} || true; fi`);
  let serverId;
  try {
    serverId = JSON.parse(answer)?.serverId;
  } catch {
    throw new Error(`Remote OpenChamber did not answer its health check on port ${port}, so the UI password was not sent`);
  }
  if (serverId !== expectedServerId) throw new Error(OTHER_MACHINE_ERROR);
};

export const issueForwardedClientToken = async (localUrl, openchamberPassword, expectedServerId) => {
  const password = typeof openchamberPassword === 'string' ? openchamberPassword.trim() : '';
  if (!password) return { token: '' };

  const issued = await issueClientTokenByPassword({
    baseUrl: localUrl,
    password,
    expectedServerIds: expectedServerId ? [expectedServerId] : [],
    loginFields: { trustDevice: true, clientLabel: 'OpenChamber Desktop SSH' },
    tokenFields: { label: 'OpenChamber Desktop SSH' },
  });
  if (issued.ok) return { token: issued.token, serverId: issued.serverId };
  if (issued.otherMachine) throw new Error(OTHER_MACHINE_ERROR);
  if (issued.step === 'health' && !issued.redirected) {
    throw new Error(`The forwarded server did not answer its health check (status ${issued.status}), so the UI password was not sent.`);
  }
  if (issued.redirected) {
    throw new Error('The forwarded server answered the OpenChamber login with a redirect. The password was not sent on.');
  }
  if (issued.step === 'login') {
    throw new Error(`Configured OpenChamber UI password was rejected by forwarded server (status ${issued.status})`);
  }
  return { token: '' };
};
