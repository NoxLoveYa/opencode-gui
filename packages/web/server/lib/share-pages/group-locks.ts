import { controlErrorFields, OpenChamberControlError } from '../openchamber-control/error.js';
import { createKeyedSerializer } from '../shared/keyed-serializer.js';
import type { createSharePageStore, ShareGroup } from './store.js';

type ShareRecipient = ShareGroup['recipients'][number];

export const recipientOf = (group: ShareGroup, recipientId: string | undefined) => group.recipients.find((entry) => entry.recipientId === recipientId);

export function createGroupLocks({ store, groupIdOf, findGroup }: {
  store: Pick<ReturnType<typeof createSharePageStore>, 'get' | 'locked'>;
  groupIdOf: (sessionId: string | undefined, callId: string | undefined) => string;
  findGroup: (sessionId: string | undefined, callId: string | undefined) => Promise<ShareGroup>;
}) {
  const serialize = createKeyedSerializer();
  const withLock = <Result>(groupId: string, work: () => Promise<Result>) => serialize(groupId, () => store.locked(groupId, work).catch((error) => {
    const code = controlErrorFields(error)?.code;
    if (code === 'SHARE_RECORD_UNREADABLE') throw new OpenChamberControlError('The saved copy of this shared page cannot be read, so it was left unchanged.', 409);
    if (code !== 'SOURCE_CONTROL_LOCK_BUSY') throw error;
    throw new OpenChamberControlError('Another OpenChamber server is updating this shared page. Retry in a moment.', 409);
  }));

  const withHeld = (groupId: string, work: (group: ShareGroup) => Promise<void>) => withLock(groupId, async () => {
    const group = await store.get(groupId);
    if (group) await work(group);
  });

  const withGroup = <Result>(sessionId: string | undefined, callId: string | undefined, work: (group: ShareGroup) => Promise<Result>) => (
    withLock(groupIdOf(sessionId, callId), async () => work(await findGroup(sessionId, callId)))
  );

  const withRecipient = <Result>(sessionId: string | undefined, callId: string | undefined, recipientId: string | undefined, work: (group: ShareGroup, recipient: ShareRecipient) => Promise<Result>) => (
    withGroup(sessionId, callId, async (group) => {
      const recipient = recipientOf(group, recipientId);
      if (!recipient) throw new OpenChamberControlError('No such recipient', 404);
      return work(group, recipient);
    })
  );

  return { withLock, withHeld, withGroup, withRecipient };
}
