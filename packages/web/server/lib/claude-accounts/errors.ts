const TOKEN_PATTERN = /sk-ant-[A-Za-z0-9_-]+/g;

export const redactSecrets = (text: string): string => text.replace(TOKEN_PATTERN, '[redacted]');

export const hasErrorCode = (value: unknown): value is { code?: unknown } => value !== null && typeof value === 'object';

export class ClaudeAccountError extends Error {
  readonly code: string;
  readonly status: number;
  credentialId?: string;

  constructor(code: string, message: string, { status = 500, credentialId }: { status?: number; credentialId?: string | undefined } = {}) {
    super(redactSecrets(message));
    this.name = 'ClaudeAccountError';
    this.code = code;
    this.status = status;
    if (credentialId) this.credentialId = credentialId;
  }
}

export const toClaudeAccountError = (error: Error | string): ClaudeAccountError => {
  if (error instanceof ClaudeAccountError) return error;
  return new ClaudeAccountError('internal', error instanceof Error ? error.message : error);
};
