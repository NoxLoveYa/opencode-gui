import { listedChildren, listedRoots } from './listedChildren';
import type { SessionNode } from './types';

const pickFrom = (
  nodes: readonly SessionNode[],
  workingSessionIds: ReadonlySet<string>,
  showSubagentSessions: boolean,
): SessionNode[] => nodes.flatMap((node) => {
  const listed = listedChildren(node, showSubagentSessions);
  const picked = pickFrom(listed, workingSessionIds, showSubagentSessions);
  if (picked.length === 0 && !workingSessionIds.has(node.session.id)) return [];
  const unlisted = listed === node.children ? [] : node.children.filter((child) => !listed.includes(child));
  return [{ ...node, children: [...picked, ...unlisted] }];
});

export const pickWorkingNodes = (
  nodes: readonly SessionNode[],
  workingSessionIds: ReadonlySet<string>,
  showSubagentSessions: boolean,
): SessionNode[] => pickFrom(listedRoots(nodes, showSubagentSessions), workingSessionIds, showSubagentSessions);
