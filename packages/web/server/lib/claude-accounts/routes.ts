import { z } from 'zod';

import type { Application, ExpressFactory, NextFunction, Request, RequestHandler, Response } from '../shared/http-contracts.js';
import { ClaudeAccountError, redactSecrets, toClaudeAccountError } from './errors.js';
import type { ClaudeAccountsRuntime } from './runtime.js';

const ROUTE = '/api/openchamber/claude-accounts';

const startLoginSchema = z.object({
  credentialId: z.string().min(1).max(200).optional(),
  label: z.string().max(200).optional(),
  email: z.string().max(320).optional(),
});
const codeSchema = z.object({ code: z.string().min(1).max(4096) });
const credentialSchema = z.object({ credentialId: z.string().min(1).max(200) });
const saveLiveSchema = z.object({ label: z.string().max(200).optional() });

export const registerClaudeAccountRoutes = (
  app: Application,
  { express, runtime, logger = console }: {
    express: Pick<ExpressFactory, 'json'>;
    runtime: ClaudeAccountsRuntime;
    logger?: Pick<Console, 'warn'>;
  },
): void => {
  const sendError = (res: Response, error: Error | string): Response => {
    const failure = toClaudeAccountError(error);
    if (failure.status >= 500) logger.warn(`[claude-accounts] ${failure.code}: ${failure.message}`);
    const body = { error: redactSecrets(failure.message), code: failure.code };
    return res.status(failure.status).json(failure.credentialId ? { ...body, credentialId: failure.credentialId } : body);
  };

  const requireIntent = (req: Request): void => {
    if (req.is('application/json') || req.get('x-requested-with')) return;
    throw new ClaudeAccountError('intent-required', 'This request has to come from OpenChamber.', { status: 415 });
  };

  const handler = (work: (req: Request, res: Response) => Promise<Response> | Response, { mutates = false }: { mutates?: boolean } = {}): RequestHandler => async (req, res) => {
    try {
      if (mutates) requireIntent(req);
      return await work(req, res);
    } catch (error) {
      return sendError(res, error instanceof Error ? error : String(error));
    }
  };

  const parseBody = <Schema extends z.ZodType>(schema: Schema, req: Request): z.output<Schema> => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ClaudeAccountError('invalid-request', 'Invalid request.', { status: 400 });
    return parsed.data;
  };

  const json = express.json({ limit: '16kb' });
  const loginIdOf = (req: Request): string => req.params.loginId ?? '';

  app.get(ROUTE, handler(async (_req, res) => res.json(await runtime.getState())));

  app.post(`${ROUTE}/logins`, json, handler(async (req, res) => (
    res.json(await runtime.startLogin(parseBody(startLoginSchema, req)))
  ), { mutates: true }));

  app.get(`${ROUTE}/logins/:loginId`, handler(async (req, res) => res.json(runtime.getLogin(loginIdOf(req)))));

  app.post(`${ROUTE}/logins/:loginId/code`, json, handler(async (req, res) => {
    runtime.submitCode(loginIdOf(req), parseBody(codeSchema, req).code);
    return res.json({ ok: true });
  }, { mutates: true }));

  app.post(`${ROUTE}/logins/:loginId/retry`, json, handler(async (req, res) => {
    runtime.retryLogin(loginIdOf(req));
    return res.json({ ok: true });
  }, { mutates: true }));

  app.delete(`${ROUTE}/logins/:loginId`, handler(async (req, res) => {
    runtime.cancelLogin(loginIdOf(req));
    return res.json({ ok: true });
  }, { mutates: true }));

  app.post(`${ROUTE}/adopt`, json, handler(async (req, res) => {
    await runtime.adopt(parseBody(credentialSchema, req).credentialId);
    return res.json({ ok: true });
  }, { mutates: true }));

  app.post(`${ROUTE}/save-live`, json, handler(async (req, res) => (
    res.json(await runtime.saveLiveAsNewAccount(parseBody(saveLiveSchema, req)))
  ), { mutates: true }));

  app.post(`${ROUTE}/replace-live`, json, handler(async (req, res) => {
    await runtime.replaceLive(parseBody(credentialSchema, req).credentialId);
    return res.json({ ok: true });
  }, { mutates: true }));

  app.post('/api/credential/:credentialId/activate', async (req: Request, res: Response, next: NextFunction) => {
    const credentialId = req.params.credentialId ?? '';
    let swapped: Awaited<ReturnType<ClaudeAccountsRuntime['switchForUser']>>;
    try {
      if (!(await runtime.isClaudeRow(credentialId))) return next();
      requireIntent(req);
      swapped = await runtime.switchForUser(credentialId);
    } catch (error) {
      return sendError(res, error instanceof Error ? error : String(error));
    }
    res.once('close', () => {
      const answered = res.writableFinished && res.statusCode >= 200 && res.statusCode < 300;
      if (answered || !swapped.previousCredentialId || !swapped.writtenFingerprint) return;
      runtime.switchTo(swapped.previousCredentialId, { onlyIfLiveFingerprint: swapped.writtenFingerprint }).catch((error: Error) => {
        logger.warn(`[claude-accounts] could not swap back after OpenCode did not take the account: ${toClaudeAccountError(error).message}`);
      });
    });
    return next();
  });

  app.delete('/api/credential/:credentialId', async (req: Request, res: Response, next: NextFunction) => {
    const credentialId = req.params.credentialId ?? '';
    try {
      if (!(await runtime.isClaudeRow(credentialId))) return next();
      requireIntent(req);
    } catch (error) {
      return sendError(res, error instanceof Error ? error : String(error));
    }
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        runtime.forgetAccount(credentialId).catch((error: Error) => {
          logger.warn(`[claude-accounts] could not delete the saved login: ${toClaudeAccountError(error).message}`);
        });
      }
    });
    return next();
  });
};
