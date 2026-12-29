import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Session } from '@/lib/opencode/model';
import { replaceGlobalSessionStatusById } from '@/sync/global-session-status';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import type { SessionGroup, SessionNode } from '../types';
import type { ProjectSection } from '../projects/sessionProjectRender';
import type { SessionSidebarBlock } from '../sessionSidebarBlocks';
import { installHookTestDom } from '../test-utils/testDom';
import { useWorkingSessionIds } from './useWorkingSessionIds';

// SAFETY: the hook only reads session identity.
const node = (id: string): SessionNode => ({ session: { id } as Session, children: [], worktree: null });
const section = (projectId: string, ids: string[]): ProjectSection => ({
  project: { id: projectId, normalizedPath: `/${projectId}` },
  groups: [{ id: 'main', label: 'main', branch: null, description: null, isMain: true, worktree: null, directory: `/${projectId}`, folderScopeKey: `/${projectId}`, sessions: ids.map(node) } satisfies SessionGroup],
});

const SECTIONS = [section('a', ['a-busy', 'a-idle']), section('b', ['b-busy'])];
const BUSY = new Map([
  ['a-busy', { status: { type: 'busy' as const }, directory: '/a' }],
  ['b-busy', { status: { type: 'busy' as const }, directory: '/b' }],
]);
// SAFETY: the unread rule only reads identity, parent and times.
const finished = (id: string, viewed?: number): Session => ({ id, time: { created: 1, updated: 2, idle: 2, viewed } } as Session);
const setSessions = (...sessions: Session[]): void => {
  useGlobalSessionsStore.setState({ entityById: new Map(sessions.map((session) => [session.id, session])) });
};
const PROJECTS_BLOCK: SessionSidebarBlock = { kind: 'projects' };
const NONE: ReadonlySet<string> = new Set();

type Options = Partial<Parameters<typeof useWorkingSessionIds>[0]>;

const renderWorkingIds = async (options: Options): Promise<{ read: () => ReadonlySet<string> | undefined; unmount: () => Promise<void> }> => {
  const dom = installHookTestDom();
  const root = createRoot(dom.container);
  let captured: ReadonlySet<string> | undefined;
  const Harness = () => {
    captured = useWorkingSessionIds({
      sections: SECTIONS, blocks: [PROJECTS_BLOCK], timelineActive: false, collapsedProjects: new Set(['a']),
      movedSessionIds: NONE, movedGroupKeys: NONE, dragging: false, singleProjectMode: false, showOnlyMainWorkspace: false,
      ...options,
    });
    return null;
  };
  await act(async () => root.render(React.createElement(Harness)));
  return {
    read: () => captured,
    unmount: async () => {
      await act(async () => root.unmount());
      dom.restore();
    },
  };
};

const sorted = (ids: ReadonlySet<string> | undefined): string[] | undefined => (ids ? [...ids].sort() : undefined);

describe('useWorkingSessionIds', () => {
  beforeEach(() => {
    replaceGlobalSessionStatusById(BUSY);
    useSessionDisplayStore.setState({ showWorkingInCollapsedProjects: true });
  });
  afterEach(() => {
    replaceGlobalSessionStatusById(new Map());
    setSessions();
    useSessionUIStore.setState({ currentSessionId: null });
    useSessionDisplayStore.setState({ showWorkingInCollapsedProjects: true });
  });

  test('lists the working sessions of the folded projects only', async () => {
    const view = await renderWorkingIds({});
    expect(sorted(view.read())).toEqual(['a-busy']);
    await view.unmount();
  });

  test('keeps a finished session of a folded project until it is seen', async () => {
    const sections = [section('a', ['a-busy', 'a-unread', 'a-read']), section('b', ['b-unread'])];
    setSessions(finished('a-unread'), finished('a-read', 2), finished('b-unread'));
    const view = await renderWorkingIds({ sections });
    expect(sorted(view.read())).toEqual(['a-busy', 'a-unread']);

    await act(async () => setSessions(finished('a-unread', 2), finished('a-read', 2), finished('b-unread')));
    expect(sorted(view.read())).toEqual(['a-busy']);
    await view.unmount();
  });

  test('keeps a finished session listed after it is opened, until another one is', async () => {
    const sections = [section('a', ['a-unread', 'a-read'])];
    setSessions(finished('a-unread'), finished('a-read', 2));
    const view = await renderWorkingIds({ sections });

    await act(async () => {
      useSessionUIStore.setState({ currentSessionId: 'a-unread' });
      setSessions(finished('a-unread', 2), finished('a-read', 2));
    });
    expect(sorted(view.read())).toEqual(['a-unread']);

    await act(async () => useSessionUIStore.setState({ currentSessionId: 'a-read' }));
    expect(sorted(view.read())).toEqual([]);
    await view.unmount();
  });

  test('keeps the open session listed when it finishes', async () => {
    useSessionUIStore.setState({ currentSessionId: 'a-busy' });
    const view = await renderWorkingIds({});
    await act(async () => replaceGlobalSessionStatusById(new Map()));
    expect(sorted(view.read())).toEqual(['a-busy']);
    await view.unmount();
  });

  test('passes nothing to the row model when the setting is off', async () => {
    useSessionDisplayStore.setState({ showWorkingInCollapsedProjects: false });
    const view = await renderWorkingIds({});
    expect(view.read()).toBeUndefined();
    await view.unmount();
  });

  test('passes nothing while a project or section is dragged, and in single-project or main-workspace views', async () => {
    for (const options of [{ dragging: true }, { singleProjectMode: true }, { showOnlyMainWorkspace: true }]) {
      const view = await renderWorkingIds(options);
      expect(view.read()).toBeUndefined();
      await view.unmount();
    }
  });

  test('follows the setting while mounted', async () => {
    const view = await renderWorkingIds({});
    expect(sorted(view.read())).toEqual(['a-busy']);
    await act(async () => useSessionDisplayStore.setState({ showWorkingInCollapsedProjects: false }));
    expect(view.read()).toBeUndefined();
    await view.unmount();
  });

  test('ignores projects whose header the sidebar does not draw', async () => {
    const timeline = await renderWorkingIds({ timelineActive: true });
    expect(sorted(timeline.read())).toEqual([]);
    await timeline.unmount();

    const claimed = await renderWorkingIds({ blocks: [{ kind: 'projects', excludedProjectIds: new Set(['a']) }] });
    expect(sorted(claimed.read())).toEqual([]);
    await claimed.unmount();
  });

  test('lists a project of a project group even in the timeline view', async () => {
    const blocks: SessionSidebarBlock[] = [PROJECTS_BLOCK, { kind: 'project-group', id: 'g', name: 'G', projectIds: ['a'], hideWhenEmpty: false, preview: false }];
    const view = await renderWorkingIds({ blocks, timelineActive: true });
    expect(sorted(view.read())).toEqual(['a-busy']);
    await view.unmount();
  });
});
