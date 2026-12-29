import { useUIStore } from '@/stores/useUIStore';

import { parseBoolean, parseChatWidth, parseOneOf } from './parsers';
import type { SettingsFieldSpec } from './registry';

type UIStoreState = ReturnType<typeof useUIStore.getState>;

const storeBinding = <K extends 'chatWidth' | 'chatPresence' | 'defaultMascot'>(
    key: K,
    write: (value: UIStoreState[K]) => void,
): NonNullable<SettingsFieldSpec<UIStoreState[K]>['ui']> => ({
    read: () => useUIStore.getState()[key],
    write,
    autoSave: true,
    initial: () => useUIStore.getInitialState()[key],
});

const field = <T>(spec: SettingsFieldSpec<T>): SettingsFieldSpec<T> => spec;

export const CHAT_LAYOUT_DEVICE_KEYS = ['mascotVoice', 'lastMascotMode'] as const;

export const CHAT_LAYOUT_FIELDS = {
    chatWidth: field({
        scope: 'profile',
        perSurface: true,
        parse: parseChatWidth,
        ui: storeBinding('chatWidth', (value) => useUIStore.getState().setChatWidth(value)),
    }),
    wideChatLayoutEnabled: field({ scope: 'profile', perSurface: true, parse: parseBoolean }),
    chatPresence: field({
        scope: 'profile',
        perSurface: true,
        parse: parseOneOf(['classic', 'companion', 'stage']),
        ui: storeBinding('chatPresence', (value) => useUIStore.getState().setChatPresence(value)),
    }),
    defaultMascot: field({
        scope: 'profile',
        parse: parseOneOf(['claude', 'astra', 'whale', 'none']),
        ui: storeBinding('defaultMascot', (value) => useUIStore.getState().setDefaultMascot(value)),
    }),
};
