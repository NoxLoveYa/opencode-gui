
export const SERVER_REDIRECT = 'server-redirect';

export class ServerRedirectError extends Error {
  constructor() {
    super(SERVER_REDIRECT);
    this.name = 'ServerRedirectError';
  }
}

export const isRedirectResponse = ({ status, type }: { status: number; type?: ResponseType }): boolean =>
  type === 'opaqueredirect' || (status >= 300 && status < 400 && status !== 304);
