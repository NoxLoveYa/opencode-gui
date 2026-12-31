import { z } from 'zod';

import { hasErrorCode } from './errors.js';

export const POLL_INTERVAL_MS = 60_000;
export const SESSION_STALE_MS = 10 * 60_000;

const CLAUDE_PROVIDER_ID = 'claude-agent';
const MAX_REMEMBERED_SESSIONS = 500;

const statusEventSchema = z.object({
  properties: z.object({
    sessionID: z.string().min(1),
    status: z.object({ type: z.string().min(1) }).optional(),
    info: z.object({ type: z.string().min(1) }).optional(),
  }),
});
const sessionIdEventSchema = z.object({ properties: z.object({ sessionID: z.string().min(1) }) });
const deletedEventSchema = z.object({
  properties: z.object({ sessionID: z.string().min(1).optional(), info: z.object({ id: z.string().min(1) }).optional() }),
});
const messageEventSchema = z.object({
  properties: z.object({
    info: z.object({
      sessionID: z.string().min(1),
      providerID: z.string().min(1),
      role: z.literal('assistant').optional(),
      time: z.object({ completed: z.number().optional() }).optional(),
    }),
  }),
});
const looseSessionSchema = z.object({
  properties: z.object({
    sessionID: z.string().min(1).optional(),
    info: z.object({ sessionID: z.string().min(1).optional() }).optional(),
    part: z.object({ sessionID: z.string().min(1).optional() }).optional(),
  }),
});

const payloadSchema = z.object({ type: z.string().optional() }).passthrough();

export type UsagePayload = z.infer<typeof payloadSchema>;

export interface UsageSchedulerOptions {
  tick: () => Promise<{ polling: boolean; nextPollMs?: number | undefined }>;
  onSessionStart?: () => void;
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  now?: () => number;
  intervalMs?: number;
  logger?: Pick<Console, 'warn'>;
}

export interface UsageEventHub {
  subscribeEvent: (listener: (event: { translated?: () => UsagePayload[]; payload?: unknown } | undefined) => void) => () => void;
  subscribeStatus?: ((listener: (status: { type?: string } | undefined) => void) => () => void) | undefined;
}

export const createUsageScheduler = ({
  tick,
  onSessionStart = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = Date.now,
  intervalMs = POLL_INTERVAL_MS,
  logger = console,
}: UsageSchedulerOptions) => {
  const busy = new Map<string, number>();
  const providers = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inRound = false;
  let kickAgain = false;

  const usesClaude = (sessionId: string): boolean => {
    const provider = providers.get(sessionId);
    return provider === undefined || provider === CLAUDE_PROVIDER_ID;
  };
  const claudeSessionBusy = () => {
    for (const [sessionId, heardAt] of busy) {
      if (now() - heardAt > SESSION_STALE_MS) busy.delete(sessionId);
    }
    return [...busy.keys()].some(usesClaude);
  };

  const stopTimer = () => {
    if (timer === null) return;
    clearTimer(timer);
    timer = null;
  };

  const round = async () => {
    timer = null;
    inRound = true;
    kickAgain = false;
    let polling = true;
    let nextPollMs: number = intervalMs;
    try {
      const result = await tick();
      polling = result.polling;
      nextPollMs = result.nextPollMs ?? intervalMs;
    } catch (error) {
      logger.warn(`[claude-accounts] usage guard round failed: ${hasErrorCode(error) ? error.code : 'error'}`);
    }
    inRound = false;
    if (kickAgain) {
      void round();
      return;
    }
    if (polling && claudeSessionBusy() && timer === null) {
      timer = setTimer(() => void round(), nextPollMs);
      timer.unref?.();
    }
  };

  const kick = () => {
    if (inRound) {
      kickAgain = true;
      return;
    }
    if (timer !== null || !claudeSessionBusy()) return;
    void round();
  };

  const noteStatus = (sessionId: string, type: string): void => {
    if (type !== 'busy' && type !== 'retry') {
      busy.delete(sessionId);
      if (!claudeSessionBusy()) stopTimer();
      return;
    }
    const known = busy.has(sessionId);
    busy.set(sessionId, now());
    if (known || !usesClaude(sessionId)) return;
    onSessionStart();
    stopTimer();
    void round();
  };

  const noteProvider = (sessionId: string, providerId: string): void => {
    if (providers.get(sessionId) !== providerId) {
      providers.delete(sessionId);
      providers.set(sessionId, providerId);
      const oldest = providers.keys().next();
      if (providers.size > MAX_REMEMBERED_SESSIONS && !oldest.done) providers.delete(oldest.value);
    }
    if (!claudeSessionBusy()) stopTimer();
  };

  const forgetSession = (sessionId: string): void => {
    busy.delete(sessionId);
    providers.delete(sessionId);
    if (!claudeSessionBusy()) stopTimer();
  };

  const reset = () => {
    busy.clear();
    stopTimer();
  };

  const processPayload = (payload: UsagePayload): void => {
    const type = payloadSchema.safeParse(payload).data?.type;
    if (type === 'session.status') {
      const status = statusEventSchema.safeParse(payload);
      if (!status.success) return;
      const { sessionID, status: current, info } = status.data.properties;
      const statusType = current?.type ?? info?.type;
      if (statusType) noteStatus(sessionID, statusType);
      return;
    }
    if (type === 'session.idle') {
      const idle = sessionIdEventSchema.safeParse(payload);
      if (idle.success) noteStatus(idle.data.properties.sessionID, 'idle');
      return;
    }
    if (type === 'session.deleted') {
      const deleted = deletedEventSchema.safeParse(payload);
      const id = deleted.success ? deleted.data.properties.info?.id ?? deleted.data.properties.sessionID : undefined;
      if (id) forgetSession(id);
      return;
    }
    if (type === 'message.updated') {
      const message = messageEventSchema.safeParse(payload);
      if (!message.success) return;
      const { sessionID, providerID, role, time } = message.data.properties.info;
      noteProvider(sessionID, providerID);
      if (busy.has(sessionID)) busy.set(sessionID, now());
      else if (role === 'assistant' && time?.completed === undefined) noteStatus(sessionID, 'busy');
      return;
    }
    if (busy.size === 0) return;
    const loose = looseSessionSchema.safeParse(payload);
    if (!loose.success) return;
    const { sessionID, info, part } = loose.data.properties;
    const sessionId = sessionID ?? info?.sessionID ?? part?.sessionID;
    if (sessionId && busy.has(sessionId)) busy.set(sessionId, now());
  };

  const subscribe = (globalEventHub: UsageEventHub): (() => void) => {
    const unsubscribeEvent = globalEventHub.subscribeEvent((event) => {
      for (const payload of event?.translated?.() ?? []) processPayload(payload);
    });
    const unsubscribeStatus = globalEventHub.subscribeStatus?.((status) => {
      if (status?.type === 'connect' || status?.type === 'disconnect') reset();
    });
    return () => {
      unsubscribeEvent();
      unsubscribeStatus?.();
    };
  };

  const stop = () => {
    stopTimer();
    busy.clear();
  };

  return { noteStatus, noteProvider, processPayload, subscribe, kick, reset, stop };
};
