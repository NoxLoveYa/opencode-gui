import type { ChatPresence } from './types';

export const CHAT_PRESENCES = ['classic', 'companion', 'stage'] as const satisfies readonly ChatPresence[];