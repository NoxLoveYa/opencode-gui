import { spawnSync } from 'node:child_process';

export const runCommand = (file, args, { label = file } = {}) => {
  const result = spawnSync(file, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw new Error(`${label} could not start: ${result.error.code ?? 'unknown error'}`);
  if (result.status !== 0) {
    const detail = `${result.stderr}${result.stdout}`.trim();
    throw new Error(`${label} failed (${result.signal ?? `exit ${result.status}`})${detail ? `: ${detail}` : ''}`);
  }
  return { stdout: result.stdout, stderr: result.stderr };
};
