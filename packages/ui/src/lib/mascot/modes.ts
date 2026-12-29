import type { ChatPresence } from './types';

const STAGE_BUILT = false;

const MODES = ['classic', 'companion', 'stage'] as const satisfies readonly ChatPresence[];

export const CHAT_PRESENCES: readonly ChatPresence[] = MODES.filter((mode) => mode !== 'stage' || STAGE_BUILT);

export const shownPresence = (presence: ChatPresence): ChatPresence =>
    presence === 'stage' && !STAGE_BUILT ? 'companion' : presence;