import { afterEach, describe, expect, test } from 'bun:test';
import { useUIStore } from './useUIStore';

const originalOptions = useUIStore.persist.getOptions();
const originalState = useUIStore.getState();
afterEach(() => {
  useUIStore.persist.setOptions(originalOptions);
  useUIStore.setState(originalState, true);
});

const hydrateFrom = async (version: number, fields: Record<string, unknown>): Promise<void> => {
  useUIStore.persist.setOptions({ storage: {
    getItem: () => ({ version, state: { ...useUIStore.getInitialState(), ...fields } }),
    setItem: () => undefined,
    removeItem: () => undefined,
  } });
  await useUIStore.persist.rehydrate();
};

describe('a UI store saved with the removed window material fields', () => {
  test('loads from the version that last held them and keeps the other preferences', async () => {
    await hydrateFrom(33, {
      desktopWindowMaterial: 'mica',
      desktopWindowMaterialOpacity: 60,
      widgetCorners: 'square',
      cornerRadius: 12,
    });
    expect(useUIStore.getState().widgetCorners).toBe('square');
    expect(useUIStore.getState().cornerRadius).toBe(12);
  });

  test('does not write the removed fields back', async () => {
    await hydrateFrom(originalOptions.version!, { desktopWindowMaterial: 'acrylic', desktopWindowMaterialOpacity: 40 });
    const saved = originalOptions.partialize?.(useUIStore.getState()) ?? {};
    expect(saved).not.toHaveProperty('desktopWindowMaterial');
    expect(saved).not.toHaveProperty('desktopWindowMaterialOpacity');
  });
});
