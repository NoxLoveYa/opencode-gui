import { listedChildren, listedRoots } from './listedChildren';
import type { SessionNode } from './types';

const pickFrom = (
  nodes: readonly SessionNode[],
  workingSessionIds: ReadonlySet<string>,
  showSubagentSessions: boolean,
): SessionNode[] => nodes.flatMap((node) => {
  const children = pickFrom(listedChildren(node, showSubagentSessions), workingSessionIds, showSubagentSessions);
  if (children.length === 0 && !workingSessionIds.has(node.session.id)) return [];
  return [{ ...node, children }];
});

export const pickWorkingNodes = (
  nodes: readonly SessionNode[],
  workingSessionIds: ReadonlySet<string>,
  showSubagentSessions: boolean,
): SessionNode[] => pickFrom(listedRoots(nodes, showSubagentSessions), workingSessionIds, showSubagentSessions);
