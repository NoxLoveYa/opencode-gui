import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { classifyLimitFailure, LIMIT_ERROR_TYPES, reportSchema, parseModelSetting } from './policy.js';
import type { FailoverModel, LimitReport } from './policy.js';
import type { Application, ExpressFactory, Request } from '../shared/http-contracts.js';

export type LimitFailoverAnnouncement = {
  kind: 'account';
  sessionId: string;
  providerId: string;
  fromAccount: string | null;
  toAccount: string;
} | {
  kind: 'model';
  sessionId: string;
  providerId: string;
  modelId: string;
  toProviderId: string;
  toModelId: string;
};

export type LimitFailoverDecision =
  | { action: 'none' }
  | { action: 'retry' }
  | { action: 'activate-credential'; credentialID: string; ticket?: string }
  | { action: 'switch-model'; model: FailoverModel; ticket: string };

export interface ClaudeAccountsFailover {
  isAvailable: () => boolean;
  hasSavedLogin: (credentialId: string) => boolean;
  syncLiveToStore: (options?: { budgetMs?: number }) => Promise<object | null>;
  switchTo: (
    credentialId: string,
    options?: { budgetMs?: number | undefined; onlyIfLiveFingerprint?: string | null | undefined },
  ) => Promise<{ previousCredentialId: string | null; writtenFingerprint: string | null }>;
  isExhausted?: (credentialId: string) => boolean;
  markExhausted?: (credentialId: string, until: number) => void;
  recentSwitchAt?: (credentialId: string) => number | undefined;
}

export interface LimitFailoverDependencies {
  fsPromises: typeof import('node:fs/promises');
  path: typeof import('node:path');
  instanceDir: string;
  readSettings: () => Promise<StoredFailoverSettings | null>;
  authorizeRequest: (req: Request) => boolean;
  broadcastUiEvent?: (event: { type: 'openchamber:limit-failover'; properties: LimitFailoverAnnouncement }) => void;
  now?: () => number;
  claudeAccounts?: ClaudeAccountsFailover | null;
}

export interface StoredFailoverSettings {
  accountSwitchProviders?: unknown;
  fallbackModel?: unknown;
  fallbackVariant?: unknown;
}

const isStoredModelSelection = (value: unknown): value is string => typeof value === 'string';

interface SwitchTicket {
  sessionID: string;
  credentialID: string | null;
  swappedFromCredentialID?: string | null;
  writtenFingerprint?: string | null;
  announcement: LimitFailoverAnnouncement;
}

const settleSchema = z.object({ ticket: z.string().min(1), applied: z.boolean() });

const PLUGIN_ID = 'openchamber-limit-failover';
const ROUTE = '/api/openchamber/limit-failover';

const CLAUDE_PROVIDER_ID = 'claude-agent';

const CLAUDE_SWAP_BUDGET_MS = 2_500;

const SWITCH_GRACE_MS = 60_000;

const PLUGIN_PACKAGE_JSON = `${JSON.stringify({
  name: PLUGIN_ID,
  version: '0.0.0',
  private: true,
  type: 'module',
  exports: { '.': './index.js' },
}, null, 2)}\n`;

export const LIMIT_FAILOVER_PLUGIN_HELPERS = `const LIMIT_ERROR_TYPES = new Set(${JSON.stringify([...LIMIT_ERROR_TYPES])})
const LIMIT_FAILOVER_ROUTE = ${JSON.stringify(ROUTE)}

// Location-scoped reads answer { location, data }.
const failoverAccounts = async (ctx, providerID) => {
  const provider = (await ctx.provider.get({ providerID }).catch(() => undefined))?.data
  const integrationID = provider?.integrationID ?? providerID
  const integration = (await ctx.integration.get({ integrationID }).catch(() => undefined))?.data
  const active = await ctx.integration.connection.active(integrationID).catch(() => undefined)
  return {
    credentials: (integration?.connections ?? [])
      .filter((connection) => connection.type === "credential")
      .map((connection) => ({ id: connection.id, label: connection.label })),
    activeCredentialID: active?.type === "credential" ? active.id : undefined,
  }
}
`;

export const createLimitFailoverSetupCode = ({ callbackExpr }: { callbackExpr: string }) => `    await ctx.session.hook("retry", async (event) => {
      if (!LIMIT_ERROR_TYPES.has(event.error?.type)) return
      const target = (${callbackExpr})
      if (!target) return
      try {
        const response = await fetch(target.url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + target.token },
          body: JSON.stringify({
            sessionID: event.sessionID,
            providerID: event.model.providerID,
            modelID: event.model.id,
            error: {
              type: event.error.type,
              message: event.error.message,
              body: event.error.response?.body,
              retryAfterMs: event.error.retryAfterMs,
            },
            proposed: event.decision,
            ...(await failoverAccounts(ctx, event.model.providerID)),
          }),
          signal: AbortSignal.timeout(10_000),
        })
        if (!response.ok) return
        const answer = await response.json()
        if (answer.action === "retry") {
          event.decision = { retry: true, delay: 0 }
          return
        }
        if (answer.action !== "activate-credential" && answer.action !== "switch-model") return
        // The server announces a switch only once it happened, so it hears the outcome either way.
        const settle = (applied) => answer.ticket
          ? fetch(target.url + "/settle", {
              method: "POST",
              headers: { "content-type": "application/json", authorization: "Bearer " + target.token },
              body: JSON.stringify({ ticket: answer.ticket, applied }),
              signal: AbortSignal.timeout(10_000),
            }).catch(() => undefined)
          : undefined
        try {
          if (answer.action === "activate-credential") {
            await ctx.credential.activate({ credentialID: answer.credentialID })
          } else {
            await ctx.session.switchModel({ sessionID: event.sessionID, model: answer.model })
          }
        } catch {
          await settle(false)
          return
        }
        event.decision = { retry: true, delay: 0 }
        await settle(true)
      } catch {
        // OpenCode's own decision stands when the server cannot be reached.
      }
    })`;

const PLUGIN_SOURCE = `${LIMIT_FAILOVER_PLUGIN_HELPERS}
const callback = () => {
  const base = process.env.OPENCHAMBER_AGENT_TOOL_URL
  const token = process.env.OPENCHAMBER_AGENT_TOOL_TOKEN
  if (!base || !token || !URL.canParse(base)) return null
  return { url: new URL(LIMIT_FAILOVER_ROUTE, base).href, token }
}

export default {
  id: ${JSON.stringify(PLUGIN_ID)},
  setup: async (ctx) => {
${createLimitFailoverSetupCode({ callbackExpr: 'callback()' })}
  },
}
`;

export const createLimitFailoverRuntime = ({
  fsPromises,
  path,
  instanceDir,
  readSettings,
  authorizeRequest,
  broadcastUiEvent = () => {},
  now = Date.now,
  claudeAccounts = null,
}: LimitFailoverDependencies) => {
  const pluginDirectory = path.join(instanceDir, 'limit-failover', PLUGIN_ID);

  const exhaustedUntil = new Map<string, number>();
  const switchedAt = new Map<string, number>();
  const settledAt = new Map<string, number>();
  const tickets = new Map<string, SwitchTicket & { openedAt: number }>();

  const openTicket = (at: number, ticket: SwitchTicket) => {
    const id = randomUUID();
    tickets.set(id, { ...ticket, openedAt: at });
    return id;
  };

  const forgetOldSettlements = (at: number) => {
    for (const [credentialID, when] of switchedAt) {
      if (when <= at - SWITCH_GRACE_MS) switchedAt.delete(credentialID);
    }
    for (const [key, when] of settledAt) {
      if (when <= at - SWITCH_GRACE_MS) settledAt.delete(key);
    }
    const expired: SwitchTicket[] = [];
    for (const [id, ticket] of tickets) {
      if (ticket.openedAt <= at - SWITCH_GRACE_MS) {
        tickets.delete(id);
        expired.push(ticket);
      }
    }
    return expired;
  };

  const materializePlugin = async (targetDir = instanceDir) => {
    const directory = path.join(targetDir, 'limit-failover', PLUGIN_ID);
    await fsPromises.mkdir(directory, { recursive: true });
    await fsPromises.writeFile(path.join(directory, 'package.json'), PLUGIN_PACKAGE_JSON, { mode: 0o600 });
    await fsPromises.writeFile(path.join(directory, 'index.js'), PLUGIN_SOURCE, { mode: 0o600 });
    return directory;
  };

  const isExhausted = (credentialID: string, at: number) => {
    const until = exhaustedUntil.get(credentialID);
    if (until === undefined) return false;
    if (until > at) return true;
    exhaustedUntil.delete(credentialID);
    return false;
  };

  const nextCredential = (report: LimitReport, at: number, isEligible: (candidate: LimitReport['credentials'][number]) => boolean = () => true) => {
    const { credentials, activeCredentialID } = report;
    const start = credentials.findIndex((credential) => credential.id === activeCredentialID);
    const order = start === -1
      ? credentials
      : [...credentials.slice(start + 1), ...credentials.slice(0, start)];
    return order.find((candidate) => isEligible(candidate) && !isExhausted(candidate.id, at)) ?? null;
  };

  const claudeLoginsFor = (report: LimitReport) => (report.providerID === CLAUDE_PROVIDER_ID && claudeAccounts?.isAvailable() === true ? claudeAccounts : null);

  const decideNow = async (report: LimitReport): Promise<LimitFailoverDecision> => {
    const at = now();
    const failure = classifyLimitFailure(report, at);
    if (!failure) return { action: 'none' };

    const expiredTickets = forgetOldSettlements(at);
    const active = report.activeCredentialID;
    if (active) {
      const key = `${report.sessionID}:${active}`;
      const switched = switchedAt.get(active) ?? claudeLoginsFor(report)?.recentSwitchAt?.(active);
      if (switched !== undefined && !((settledAt.get(key) ?? -Infinity) >= switched)) {
        settledAt.set(key, at);
        return { action: 'retry' };
      }
      exhaustedUntil.set(active, failure.resetAt);
      claudeLoginsFor(report)?.markExhausted?.(active, failure.resetAt);
    }

    const settings = await Promise.resolve(readSettings()).catch(() => null);
    const switchProviders = Array.isArray(settings?.accountSwitchProviders) ? settings.accountSwitchProviders : [];
    if (switchProviders.includes(report.providerID)) {
      const claude = claudeLoginsFor(report);
      const remainingBudget = () => CLAUDE_SWAP_BUDGET_MS - (now() - at);
      if (claude) {
        for (const ticket of expiredTickets) {
          if (!ticket.swappedFromCredentialID || ticket.credentialID === active || remainingBudget() <= 0) continue;
          await claude
            .switchTo(ticket.swappedFromCredentialID, { budgetMs: remainingBudget(), onlyIfLiveFingerprint: ticket.writtenFingerprint })
            .catch(() => {});
        }
        await claude.syncLiveToStore({ budgetMs: Math.max(0, remainingBudget()) });
      }
      const next = nextCredential(report, at, claude ? (candidate) => claude.hasSavedLogin(candidate.id) && !claude.isExhausted?.(candidate.id) : undefined);
      if (next) {
        if (switchedAt.has(next.id)) {
          settledAt.set(`${report.sessionID}:${next.id}`, at);
          return { action: 'activate-credential', credentialID: next.id };
        }
        let swap: Awaited<ReturnType<ClaudeAccountsFailover['switchTo']>> | null = null;
        if (claude) {
          try {
            if (remainingBudget() <= 0) throw new Error('out of time');
            swap = await claude.switchTo(next.id, { budgetMs: remainingBudget() });
          } catch {
            return { action: 'none' };
          }
        }
        settledAt.set(`${report.sessionID}:${next.id}`, at);
        switchedAt.set(next.id, at);
        const ticket = openTicket(at, {
          sessionID: report.sessionID,
          credentialID: next.id,
          swappedFromCredentialID: swap?.previousCredentialId ?? null,
          writtenFingerprint: swap?.writtenFingerprint ?? null,
          announcement: {
            kind: 'account',
            sessionId: report.sessionID,
            providerId: report.providerID,
            fromAccount: report.credentials.find((credential) => credential.id === active)?.label ?? null,
            toAccount: next.label,
          },
        });
        return { action: 'activate-credential', credentialID: next.id, ticket };
      }
    }

    const fallback = parseModelSetting(
      isStoredModelSelection(settings?.fallbackModel) ? settings.fallbackModel : undefined,
      isStoredModelSelection(settings?.fallbackVariant) ? settings.fallbackVariant : undefined,
    );
    if (fallback && !(fallback.providerID === report.providerID && fallback.id === report.modelID)) {
      const ticket = openTicket(at, {
        sessionID: report.sessionID,
        credentialID: null,
        announcement: {
          kind: 'model',
          sessionId: report.sessionID,
          providerId: report.providerID,
          modelId: report.modelID,
          toProviderId: fallback.providerID,
          toModelId: fallback.id,
        },
      });
      return { action: 'switch-model', model: fallback, ticket };
    }
    return { action: 'none' };
  };

  const settle = (ticketID: string, applied: boolean) => {
    const ticket = tickets.get(ticketID);
    if (!ticket) return false;
    tickets.delete(ticketID);
    if (applied) {
      broadcastUiEvent({ type: 'openchamber:limit-failover', properties: ticket.announcement });
    } else if (ticket.credentialID) {
      switchedAt.delete(ticket.credentialID);
      settledAt.delete(`${ticket.sessionID}:${ticket.credentialID}`);
      if (ticket.swappedFromCredentialID) {
        claudeAccounts
          ?.switchTo(ticket.swappedFromCredentialID, { budgetMs: CLAUDE_SWAP_BUDGET_MS, onlyIfLiveFingerprint: ticket.writtenFingerprint })
          .catch(() => {});
      }
    }
    return true;
  };

  let queue: Promise<void | LimitFailoverDecision> = Promise.resolve();
  const decide = (report: LimitReport) => {
    const result = queue.then(() => decideNow(report));
    queue = result.catch(() => {});
    return result;
  };

  const registerRoutes = (app: Application, express: Pick<ExpressFactory, 'json'>) => {
    app.post(ROUTE, express.json({ limit: '256kb' }), async (req, res) => {
      if (!authorizeRequest(req)) return res.status(401).json({ error: 'Unauthorized' });
      const report = reportSchema.safeParse(req.body);
      if (!report.success) return res.status(400).json({ error: 'Invalid limit report' });
      return res.json(await decide(report.data));
    });
    app.post(`${ROUTE}/settle`, express.json({ limit: '16kb' }), (req, res) => {
      if (!authorizeRequest(req)) return res.status(401).json({ error: 'Unauthorized' });
      const outcome = settleSchema.safeParse(req.body);
      if (!outcome.success) return res.status(400).json({ error: 'Invalid outcome' });
      return res.json({ settled: settle(outcome.data.ticket, outcome.data.applied) });
    });
  };

  return { pluginDirectory, materializePlugin, decide, settle, registerRoutes };
};
