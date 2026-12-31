import { z } from 'zod';

const signalTypes = [
  'source-control-providers-changed',
  'tracker-providers-changed',
  'quota-providers-changed',
  'quota-credentials-changed',
  'guests-changed',
  'guest-marks-changed',
] as const;

const claudeAccountMismatch = z.object({ selectedAccount: z.string().min(1), liveAccount: z.string().nullable() });

export type SignalEvent = { type: (typeof signalTypes)[number] } | { type: 'session-statuses-ready'; nodeId?: string } | { type: 'node-guests-changed'; nodeId: string }
  | ({ type: 'claude-account-mismatch' } & z.infer<typeof claudeAccountMismatch>);

const signalEvents = new Map<string, SignalEvent>(signalTypes.map((type) => [`openchamber:${type}`, { type }]));
const ofNode = z.object({ nodeId: z.string().regex(/^[0-9a-f]{12}$/) });

export const signalEventFor = (envelopeType: string, properties: unknown): SignalEvent | undefined => {
  const nodeId = ofNode.safeParse(properties).data?.nodeId;
  if (envelopeType === 'openchamber:session-statuses-ready') return { type: 'session-statuses-ready', nodeId };
  if (envelopeType === 'openchamber:node-guests-changed') return nodeId ? { type: 'node-guests-changed', nodeId } : undefined;
  if (envelopeType === 'openchamber:claude-account-mismatch') {
    const mismatch = claudeAccountMismatch.safeParse(properties).data;
    return mismatch ? { type: 'claude-account-mismatch', ...mismatch } : undefined;
  }
  return signalEvents.get(envelopeType);
};
