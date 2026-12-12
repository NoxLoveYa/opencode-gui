import { afterEach, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { replaceGlobalSessionStatusById, setSessionParentResolver } from '@/sync/global-session-status';
import { installHookTestDom } from '../test-utils/testDom';
import { useOpenTurnSessionIds } from './collapsedActivityState';

const renderIds = async (sessionIds: ReadonlySet<string>, enabled: boolean) => {
  const dom = installHookTestDom();
  const root = createRoot(dom.container);
  let captured: ReadonlySet<string> = new Set();
  const Harness = () => {
    captured = useOpenTurnSessionIds(sessionIds, enabled);
    return null;
  };
  await act(async () => root.render(React.createElement(Harness)));
  return {
    read: () => [...captured].sort(),
    size: () => captured.size,
    unmount: async () => {
      await act(async () => root.unmount());
      dom.restore();
    },
  };
};

const busy = (...ids: string[]) => new Map(ids.map((id) => [id, { status: { type: 'busy' as const }, directory: '/workspace' }]));

describe('useOpenTurnSessionIds', () => {
  afterEach(() => {
    replaceGlobalSessionStatusById(new Map());
    setSessionParentResolver(() => undefined);
  });

  test('answers nothing while disabled, even for a busy session', async () => {
    replaceGlobalSessionStatusById(busy('lead'));
    const view = await renderIds(new Set(['lead']), false);
    expect(view.size()).toBe(0);
    await view.unmount();
  });

  test('counts a parent as open while its child is, and only within the sessions asked about', async () => {
    setSessionParentResolver((id) => (id === 'child' ? 'lead' : undefined));
    replaceGlobalSessionStatusById(busy('child', 'elsewhere'));
    const view = await renderIds(new Set(['lead', 'child', 'idle']), true);
    expect(view.read()).toEqual(['child', 'lead']);
    await act(async () => replaceGlobalSessionStatusById(new Map()));
    expect(view.read()).toEqual([]);
    await view.unmount();
  });
});
