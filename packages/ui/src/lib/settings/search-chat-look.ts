import { mascotModesAvailable } from '@/lib/mascot/presence';

import type { SettingsSearchItem } from './search';

const available: NonNullable<SettingsSearchItem['isAvailable']> = (ctx) => (
  !ctx.isMobile && !ctx.isVSCode && mascotModesAvailable()
);

export const CHAT_LOOK_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  {
    id: 'chat.presence',
    page: 'chat',
    titleKey: 'mascot.settings.title',
    descriptionKey: 'mascot.settings.viewInfo',
    keywords: ['mascot', 'character', 'companion', 'stage', 'classic', '3d', 'avatar'],
    isAvailable: available,
  },
  {
    id: 'chat.mascot-default',
    page: 'chat',
    titleKey: 'mascot.settings.default',
    keywords: ['mascot', 'character', 'claude', 'astra', 'deepseek', 'whale'],
    isAvailable: available,
  },
  {
    id: 'chat.mascot-voice',
    page: 'chat',
    titleKey: 'mascot.settings.voice',
    keywords: ['mascot', 'voice', 'read aloud', 'speech', 'mute'],
    isAvailable: available,
  },
  {
    id: 'chat.mascot-credits',
    page: 'chat',
    titleKey: 'mascot.credits.title',
    descriptionKey: 'mascot.credits.about',
    keywords: ['mascot', 'character', 'credits', 'artist', 'license', 'licence', 'zipzippipe', 'deepseek'],
    isAvailable: available,
  },
  {
    id: 'chat.width',
    page: 'chat',
    titleKey: 'settings.openchamber.visual.field.chatWidth',
    descriptionKey: 'settings.openchamber.visual.field.chatWidthInfo',
    keywords: ['layout', 'wide', 'wider', 'full', 'width', 'column', 'messages'],
  },
];
