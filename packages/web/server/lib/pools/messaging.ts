import { z } from 'zod';
import type { messageInput, Item, Pool } from './contracts.js';
import { dependenciesFor, resourcesFor } from './queue.js';
import { resumeWorker, workerFor } from './workers.js';
import { parseNodeKey } from '../nodes/paths.js';
import { coordinatorTask, currentRequest } from './coordinator.js';
import { createMessageId } from '../dispatch-results/message.js';
import { shownId, storedId } from './names.js';
import type { createPoolStore } from './store.js';
import { peerWake } from './wake-rule.js';

type Message = Pool['messages'][number];
export const pageInput = z.strictObject({
  after: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(50).default(20),
});

export function publicMessage({ id, at, from, to, text, recipients, peer }: Message) {
  return { id, at, from, to, text, recipients, ...(peer && { peer: { squadId: peer.squadId, title: peer.title, incoming: peer.incoming } }) };
}

type Store = ReturnType<typeof createPoolStore>;

export function appendTeamContext(store: Store, pool: Pool, item: Item) {
  const attempt = item.attempt;
  if (!attempt) return;
  if (item === coordinatorTask(pool)) {
    const roster = store.owned(pool.owner).filter(p => p.poolId !== pool.poolId && !['stopping', 'stopped'].includes(p.state))
      .map(p => `${p.title} (${shownId(p.poolId)}): ${Array.from(p.goal.replace(/\s+/g, ' ')).slice(0, 120).join('')} · ${p.state === 'done' ? 'finished' : 'working'}`).join('\n');
    if (!attempt.sessionId || pool.roster !== roster) attempt.prompt += `\nOther squads of this team:\n${roster}`;
    pool.roster = roster;
  }
  const facts = store.teamFacts(pool.owner);
  if (facts.length) attempt.prompt += `\nTeam facts:\n${facts.join('\n')}`;
}

export function peerPrompt({ peer, text, fallbackFor }: Message) {
  if (fallbackFor) return text;
  if (!peer?.incoming) return '';
  const call = `squad.message {squadId:"${peer.squadId}", text}`;
  const next = peer.urgent ? `They cannot go on until you act. Do it or say no, then reply with ${call}.`
    : peer.reply ? `This answers your message. Do not reply to thank or acknowledge: use ${call} only if it asks you something or you still need something from them.`
    : peer.late ? `Reply with ${call} only if it asks you something, never to thank or acknowledge.`
      : `Reply with ${call}.`;
  return `From the coordinator of "${peer.title}" (${peer.squadId}), a peer squad of your team:\n${text}\n${next}`;
}

function savedReceipt(title: string, count: number, needsAction: boolean) {
  const saved = `Saved for "${title}", which reads it with its next turn and is not woken for it: your squads have exchanged ${count} messages with no work done in between.`;
  return needsAction ? `${saved} You already woke them once and sent the lead a second request since the last work. Wait for the lead or ask it with openchamber_report {state:"needs-decision",summary,question}.`
    : `${saved} If you cannot go on until they act, send it with needsAction:true. Otherwise go on with your own work.`;
}

function exchanged(pool: Pool, squadId: string) {
  return pool.messages.slice(pool.exchangeFrom ?? 0).filter(m => m.peer?.squadId === squadId && !m.peer.leadReceipt && !m.fallbackFor);
}

export function finishPeerRequests(store: Store, pool: Pool, words: string, save: (pool: Pool) => void) {
  const source = shownId(pool.poolId);
  for (const message of pool.messages) {
    const peer = message.peer;
    if (!peer?.incoming || peer.leadReceipt || peer.seen || peer.quiet || message.pending.length) continue;
    if (!words || peer.answered || (peer.deliveredAttempt && peer.deliveredAttempt !== coordinatorTask(pool)?.attempts)) continue;
    const asker = store.get(storedId(peer.squadId));
    const manager = asker && coordinatorTask(asker);
    if (!asker || !manager || asker.owner !== pool.owner || !['running', 'paused'].includes(asker.state)) continue;
    const request = asker.messages.find(m => m.id === peer.sourceId && m.peer?.squadId === source && !m.peer.incoming);
    if (!request?.peer || request.peer.answered || request.peer.leadReceipt) continue;
    const title = pool.title ?? pool.goal;
    const question = Array.from(message.text).slice(0, 300).join('');
    const text = `"${title}" ended its turn without answering your request ("${question}"). Its last words: "${words}". If that does not answer it, ask again with squad.message {squadId:"${source}", text}.`;
    peer.seen = peer.answered = request.peer.answered = true;
    asker.messages.push({ id: asker.messages.length + 1, at: Date.now(), from: source, text, fallbackFor: request.id,
      to: { task: manager.key }, recipients: [manager.key], pending: [manager.key],
      peer: { incoming: true, answered: true, title, squadId: source, quiet: peer.late && !peer.urgent } });
    save(asker);
  }
}

export class PeerCheck {
  readonly node: string;
  constructor(node: string) { this.node = node; }
}

function coordinatorMachine(pool: Pool, task: Item) {
  const profile = task.attempt?.profile ?? pool.roles.find(role => role.name === task.role);
  const placed = task.attempt ? task.attempt.placed : profile && resumeWorker(pool, task, profile).placed;
  if (placed) return placed;
  const nodeId = parseNodeKey(pool.directory)?.nodeId ?? (profile?.target?.kind === 'node' ? profile.target.node : undefined);
  return nodeId ? { nodeId, name: nodeId } : undefined;
}

export function routeToLead(pool: Pool, question: string, stoppingSquad?: string) {
  const sender = coordinatorTask(pool);
  const report = sender?.attempt?.report;
  if (sender && !sender.question && !report?.result && !report?.question && currentRequest(pool) && ['running', 'paused'].includes(pool.state)) {
    sender.question = question;
    pool.questionAttempt = sender.attempts;
    pool.peerQuestion = true;
  }
  pool.outbox.push({ id: createMessageId(Date.now()), kind: 'question', text: question, stoppingSquad });
}

export function markRouted(message: Message, receipt: string) {
  if (!message.peer) return;
  message.to = { agent: 'lead' };
  message.recipients = ['lead'];
  message.pending = [];
  message.peer.leadReceipt = receipt;
  delete message.peer.answered;
}

export function updateQuestion(pool: Pool, target: Pool, text: string, machine: string, sending = false) {
  const name = pool.title ?? pool.goal;
  const title = target.title ?? target.goal;
  const reason = sending ? `The coordinator of "${name}" runs on ${machine}, which needs an OpenChamber update before it can message other squads. Squad "${name}" needs something from "${title}"`
    : `Squad "${name}" needs something from "${title}", whose coordinator runs on ${machine}, which needs an OpenChamber update before squads can message it`;
  return `${reason}: ${text}. Pass it on with squad.message {squadId:"${shownId(target.poolId)}", text}, or answer "${name}" with squad.answer.`;
}

export function peerMessage(store: Store, pool: Pool, sender: Item | undefined, ref: string, text: string, needsAction: boolean, save: (pool: Pool) => void, checked: ReadonlyMap<string, boolean>) {
  if (!sender || sender !== coordinatorTask(pool)) throw new Error('Members do not message other squads. Tell your coordinator what you need from that squad; if you cannot go on without it, report state:"waiting" with that in the summary.');
  const team = store.owned(pool.owner);
  const id = team.find(p => p.poolId === storedId(ref));
  const matches = id ? [id] : team.filter(p => p.title === ref);
  const target = matches.length === 1 && matches[0] ? store.get(matches[0].poolId) : null;
  if (!target || target.owner !== pool.owner || target.poolId === pool.poolId) throw new Error(matches.length > 1 ? `${matches.length} squads of your team are titled "${ref}". Use the ID from "Other squads of this team" in your instructions.`
    : `No other squad of your team is "${ref}". Use an ID or exact title from "Other squads of this team" in your instructions.`);
  const squadId = shownId(target.poolId);
  const title = target.title ?? target.goal;
  const name = pool.title ?? pool.goal;
  const receiver = coordinatorTask(target);
  if (!receiver) throw new Error(`"${title}" has no coordinator to message. Ask the lead with openchamber_report {state:"needs-decision",summary,question}.`);
  const source = shownId(pool.poolId);
  const owed = pool.messages.filter(m => m.peer?.incoming && m.peer.squadId === squadId && m.peer.urgent && !m.peer.seen && !m.peer.leadReceipt && !m.pending.length);
  const recent = exchanged(pool, squadId);
  const wake = peerWake({ log: pool.messages.slice(pool.exchangeFrom ?? 0).filter(m => m.peer?.squadId === squadId),
    mine: recent, theirs: exchanged(target, source), owed: owed.length > 0, needsAction });
  const duplicate = pool.messages.findLast(m => m.peer?.squadId === squadId && !m.peer.incoming && m.senderAttempt === sender.attempts && m.text === text);
  if (duplicate && !(duplicate.peer?.quiet && (wake.forced || wake.toLead)) && !pool.messages.some(m => m.fallbackFor === duplicate.id && !m.pending.length)) {
    return duplicate.peer?.leadReceipt ?? (duplicate.peer?.quiet && wake.quiet ? savedReceipt(title, wake.count, needsAction) : publicMessage(duplicate));
  }
  if (pool.messages.length >= 1000) throw new Error('This squad has reached its message limit');
  const outgoing: Message = { id: pool.messages.length + 1, at: Date.now(), text, from: sender.key, to: { agent: squadId }, recipients: [squadId],
    senderTask: sender.key, senderAttempt: sender.attempts, pending: [], peer: { squadId, title, incoming: false } };
  const redirect = (question: string, receipt: string) => {
    markRouted(outgoing, receipt);
    pool.messages.push(outgoing);
    routeToLead(pool, question, target.state === 'stopping' ? target.poolId : undefined);
    save(pool);
    return receipt;
  };
  if (['done', 'stopping', 'stopped'].includes(target.state)) {
    const reason = target.closedAt !== undefined ? `is permanently closed: ${text}. Answer "${name}" with squad.answer.`
      : target.state === 'done' ? `has finished: ${text}. Reopen it with squad.enqueue {squadId:"${squadId}", outcome}, or answer "${name}" with squad.answer.`
        : `is stopped: ${text}. Resume it with squad.resume {squadId:"${squadId}"} and pass this on, or answer "${name}" with squad.answer.`;
    return redirect(`Squad "${name}" needs something from "${title}", which ${reason}`,
      `"${title}" ${target.closedAt !== undefined ? 'is closed for good' : target.state === 'done' ? 'has finished' : 'is stopped'}, so your request went to the lead, who will ${target.closedAt !== undefined ? '' : 'reopen it or '}answer you. Go on with what does not depend on it.`);
  }
  if (wake.toLead) {
    if (outgoing.peer) outgoing.peer.forced = true;
    return redirect(`Squad "${name}" needs something from "${title}" again, after it already woke it once since their last work: ${text}. Pass it on with squad.message {squadId:"${squadId}", text}, or answer "${name}" with squad.answer.`,
      `You already woke "${title}" once since your squads last got work done, so this one went to the lead. Go on with what does not depend on it.`);
  }
  for (const [subject, task] of [[target, receiver], [pool, sender]] as const) {
    const machine = coordinatorMachine(subject, task);
    if (!machine) continue;
    const supported = checked.get(machine.nodeId);
    if (supported === undefined) return new PeerCheck(machine.nodeId);
    if (!supported) {
      return redirect(updateQuestion(pool, target, text, machine.name, subject === pool), updateReceipt(subject, machine.name));
    }
  }
  if (target.messages.length >= 1000) throw new Error('This squad has reached its message limit');
  const answer = pool.messages.some(m => m.peer?.incoming && m.peer.squadId === squadId && !m.peer.answered && !m.peer.leadReceipt);
  const reply = pool.messages.some(m => m.peer?.incoming && m.peer.squadId === squadId && !m.peer.answered && !m.peer.reply && !m.peer.leadReceipt && !m.pending.length);
  const late = recent.some(m => m.peer?.reply);
  const { quiet, urgent, forced } = wake;
  for (const m of owed) if (m.peer) delete m.peer.urgent;
  for (const m of pool.messages) if (m.peer?.incoming && m.peer.squadId === squadId && !m.peer.leadReceipt) m.peer.answered = true;
  for (const m of target.messages) if (m.peer?.squadId === source && !m.peer.incoming && !m.peer.leadReceipt) m.peer.answered = true;
  if (outgoing.peer) Object.assign(outgoing.peer, { answered: answer, reply, late, quiet, urgent, forced });
  pool.messages.push(outgoing);
  target.messages.push({ id: target.messages.length + 1, at: outgoing.at, text, from: source, to: { task: receiver.key }, recipients: [receiver.key],
    pending: [receiver.key], peer: { squadId: source, title: name, incoming: true, answered: answer, reply, late, quiet, urgent, forced, sourceId: outgoing.id } });
  save(pool);
  save(target);
  return quiet ? savedReceipt(title, wake.count, needsAction) : publicMessage(outgoing);
}

export function updateReceipt(subject: Pool, machine: string) {
  return `The coordinator of "${subject.title ?? subject.goal}" runs on ${machine}, which needs an OpenChamber update; your request went to the lead.`;
}

export function messagePage(pool: Pick<Pool, 'messages'>, { after, limit }: z.infer<typeof pageInput>) {
  const messages = pool.messages.slice(after, after + limit).map(publicMessage);
  return { messages, after: messages.at(-1)?.id ?? after, hasMore: after + messages.length < pool.messages.length };
}

function nameOf(pool: Pool, task: Item) {
  if (task.attempt) return task.attempt.worker;
  if (task.state === 'done') return task.history?.at(-1)?.worker;
  const profile = pool.roles.find(role => role.name === task.role);
  return profile && workerFor(task, profile);
}

function matches(pool: Pool, to: Message['to'], task: Item, sender?: Item) {
  if ('task' in to) return task.key === to.task;
  if ('tasks' in to) return to.tasks.includes(task.key);
  if ('agent' in to) return nameOf(pool, task) === to.agent;
  if ('role' in to) return task.role === to.role;
  if (to.group !== 'related') return resourcesFor(task).includes(to.group);
  return sender && (dependenciesFor(pool, sender).includes(task.key) || dependenciesFor(pool, task).includes(sender.key) ||
    resourcesFor(task).some(resource => resourcesFor(sender).includes(resource)));
}

function destination(pool: Pool, task: Item) {
  const worker = nameOf(pool, task);
  const active = worker && pool.tasks.find(t => !t.replyTo && t.attempt?.worker === worker && !t.attempt.report && !t.attempt.delivered);
  if (active) return active.key;
  if (task.state !== 'cancelled') return task.key;
}

export function readdressPending(pool: Pool, item: Item) {
  if (pool.state !== 'running' && pool.state !== 'paused') return;
  for (const message of pool.messages) {
    if (!message.pending.includes(item.key)) continue;
    const next = destination(pool, item);
    message.pending = message.pending.filter(key => key !== item.key);
    if (next && !message.pending.includes(next)) message.pending.push(next);
  }
}

export function sendMessage(pool: Pool, { to, text }: z.infer<typeof messageInput>, sender?: Item) {
  if ('tasks' in to) {
    to.tasks = [...new Set(to.tasks)].sort();
    const unknown = to.tasks.find(key => !pool.tasks.some(t => t.key === key && t.state !== 'cancelled'));
    if (unknown) throw new Error(`Unknown or cancelled task: ${unknown}`);
  }
  const name = sender && nameOf(pool, sender);
  const from = sender?.replyTo ?? name ?? sender?.key ?? 'owner';
  const duplicate = pool.messages.find(m => !m.peer && m.senderTask === sender?.key && m.senderAttempt === sender?.attempts &&
    m.text === text && JSON.stringify(m.to) === JSON.stringify(to));
  if (duplicate && (sender || !('task' in to) || to.task !== coordinatorTask(pool)?.key || duplicate.pending.length)) return publicMessage(duplicate);
  if (sender?.replyTo && !('task' in to || 'agent' in to)) throw new Error('Send a direct reply to an active teammate');
  if (pool.messages.length >= 1000) throw new Error('This squad has reached its message limit');
  const id = pool.messages.length + 1;
  const wakeDepth = sender?.messageDepth ?? 0;
  const recipients = new Map<string, string>();
  const addressed: NonNullable<Message['addressed']> = [];
  const candidates = pool.tasks.filter(t => t !== sender && t.key !== sender?.replyTo && !t.replyTo &&
    t.state !== 'cancelled' && matches(pool, to, t, sender));
  if ('agent' in to) candidates.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  for (const task of candidates) {
    if (sender?.replyTo && (!task.attempt || task.attempt.report || task.attempt.delivered)) continue;
    if (task.awaitingVerdict && task.state === 'blocked' && ('task' in to || 'tasks' in to)) {
      task.state = 'queued';
      task.queuedAt = Date.now();
      task.continueAfterQuestion = true;
      delete task.awaitingVerdict;
      delete task.finishedAt;
      recipients.set(task.key, task.key);
      addressed.push({ key: task.key, attempt: task.attempts + 1 });
      continue;
    }
    const worker = nameOf(pool, task);
    if (worker && worker === name) continue;
    const recipient = 'tasks' in to ? task.key : worker ?? task.key;
    if (recipients.has(recipient)) continue;
    const target = destination(pool, task);
    if (target) {
      recipients.set(recipient, target);
      const assigned = pool.tasks.find(t => t.key === target);
      const source = assigned?.replyTo ? task : assigned ?? task;
      addressed.push({ key: source.key, attempt: source.attempts + Number(source.state === 'queued') });
    }
  }
  if (!recipients.size) throw new Error('No other worker can receive this squad message');
  if ('tasks' in to && to.tasks.some(key => key !== sender?.key && !recipients.has(key))) {
    throw new Error('Some requested tasks cannot receive this message. Check squad.status and choose the recipients again.');
  }
  const message = { id, at: Date.now(), from, to, text, recipients: [...recipients.keys()],
    senderTask: sender?.key, senderAttempt: sender?.attempts, addressed, wakeDepth, pending: [...new Set(recipients.values())] };
  pool.messages.push(message);
  return publicMessage(message);
}

export function messagePrompt(pool: Pool, item: Item) {
  const pending = pool.messages.filter(message => message.pending.includes(item.key));
  const incoming = pending.filter(message => !message.peer);
  const source = item.replyTo && pool.tasks.find(t => t.key === item.replyTo);
  const agreements = source ? pool.messages.filter(m => !incoming.includes(m) && (
    (m.senderTask === source.key && m.senderAttempt === item.replyAttempt) ||
    m.addressed?.some(address => address.key === source.key && address.attempt === item.replyAttempt) ||
    (!m.addressed && 'task' in m.to && m.to.task === source.key)
  )) : [];
  for (const message of pending) {
    message.pending = message.pending.filter(key => key !== item.key);
    if (message.peer?.incoming) message.peer.deliveredAttempt = item.attempts + 1;
  }
  return [
    ...pending.filter(m => m.peer).map(peerPrompt),
    ...(agreements.length ? [`Saved agreements for ${item.replyTo} (${agreements.length}, last 4 shown): ${JSON.stringify(agreements.slice(-4).map(publicMessage))}`] : []),
    ...(incoming.length ? [`${item === coordinatorTask(pool) ? 'Latest' : 'Incoming'} messages (${incoming.length}, read earlier ones with squad.messages): ${JSON.stringify(incoming.slice(-4).map(publicMessage))}`] : []),
  ].join('\n');
}

export function hasMessages(pool: Pool) {
  if (pool.state !== 'running' && pool.state !== 'paused') return false;
  return pool.tasks.some(({ attempt, key }) => attempt?.admitted && !attempt.delivered && !attempt.report &&
    ((attempt.knowledgeAfter ?? 0) < (pool.knowledgeNewest ?? 0) || pool.messages.some(m => m.pending.includes(key))));
}
