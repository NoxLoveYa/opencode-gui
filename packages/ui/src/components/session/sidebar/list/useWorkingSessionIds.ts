import React from 'react';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import type { ProjectSection } from '../projects/sessionProjectRender';
import type { SessionSidebarBlock } from '../sessionSidebarBlocks';
import { collectGroupActivityNodes, collectActivityIds, useOpenTurnSessionIds, useUnreadSessionIds } from '../sessions/collapsedActivityState';

const NOTHING_FOLDED = collectActivityIds([]);

type WorkingSessionIdsArgs = {
  sections: readonly ProjectSection[];
  blocks: readonly SessionSidebarBlock[];
  timelineActive: boolean;
  collapsedProjects: ReadonlySet<string>;
  movedSessionIds: ReadonlySet<string>;
  movedGroupKeys: ReadonlySet<string>;
  dragging: boolean;
  singleProjectMode: boolean;
  showOnlyMainWorkspace: boolean;
};

const projectIdsWithHeader = (blocks: readonly SessionSidebarBlock[], sections: readonly ProjectSection[], timelineActive: boolean): ReadonlySet<string> => {
  const ids = new Set<string>();
  for (const block of blocks) {
    if (block.kind === 'project-group') block.projectIds.forEach((id) => ids.add(id));
    else if (block.kind === 'projects' && !timelineActive) {
      for (const section of sections) if (!block.excludedProjectIds?.has(section.project.id)) ids.add(section.project.id);
    }
  }
  return ids;
};

export const useWorkingSessionIds = ({
  sections, blocks, timelineActive, collapsedProjects, movedSessionIds, movedGroupKeys, dragging, singleProjectMode, showOnlyMainWorkspace,
}: WorkingSessionIdsArgs): ReadonlySet<string> | undefined => {
  const enabled = useSessionDisplayStore((state) => state.showWorkingInCollapsedProjects)
    && !dragging && !singleProjectMode && !showOnlyMainWorkspace;
  const folded = React.useMemo(() => {
    if (!enabled || collapsedProjects.size === 0) return NOTHING_FOLDED;
    const withHeader = projectIdsWithHeader(blocks, sections, timelineActive);
    return collectActivityIds(sections
      .filter((section) => collapsedProjects.has(section.project.id) && withHeader.has(section.project.id))
      .flatMap((section) => collectGroupActivityNodes(section.groups, { projectId: section.project.id, movedSessionIds, movedGroupKeys })));
  }, [blocks, collapsedProjects, enabled, movedGroupKeys, movedSessionIds, sections, timelineActive]);
  const working = useOpenTurnSessionIds(folded.openTurnCandidates, folded.active.size > 0, folded.linkedOwners);
  const unread = useUnreadSessionIds(folded.active);
  const listed = React.useMemo(() => (unread.size === 0 ? working : new Set([...working, ...unread])), [unread, working]);
  const openId = useSessionUIStore((state) => (
    state.currentSessionId && folded.active.has(state.currentSessionId) ? state.currentSessionId : null
  ));
  const [lastShownKey, setLastShownKey] = React.useState('');
  // Opening a finished session marks it read, which must not pull its row from under the click.
  const heldId = openId && !listed.has(openId) && lastShownKey.split('\n').includes(openId) ? openId : null;
  const shown = React.useMemo(() => (heldId ? new Set([...listed, heldId]) : listed), [heldId, listed]);
  const shownKey = [...shown].join('\n');
  if (enabled && shownKey !== lastShownKey) setLastShownKey(shownKey);
  return enabled ? shown : undefined;
};
