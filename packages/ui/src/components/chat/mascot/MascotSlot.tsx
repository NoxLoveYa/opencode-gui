import React from 'react';

import { useChatSurfaceMode } from '@/components/chat/useChatSurfaceMode';
import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';
import { useStagePresence } from '@/hooks/useStageTranscript';
import { useDeviceInfo } from '@/lib/device';
import { mascotModesAvailable } from '@/lib/mascot/presence';
import { afterDelay } from '@/lib/timing/afterDelay';
import { useUIStore } from '@/stores/useUIStore';
import type { MascotColumnProps } from './MascotColumn';

// How long a saved Stage hides the transcript for a view that has not arrived.
const COVER_LIMIT_MS = 5000;

let loaded: React.FC<MascotColumnProps> | null = null;
const load = async () => {
    loaded = (await import('./MascotColumn')).MascotColumn;
    return loaded;
};

if (mascotModesAvailable() && useUIStore.getState().chatPresence !== 'classic') void load().catch(() => undefined);

export const MascotSlot: React.FC<MascotColumnProps & { pinned: boolean }> = ({ pinned, ...props }) => {
    const { isMobile } = useDeviceInfo();
    const miniChat = useChatSurfaceMode() === 'mini-chat';
    const presence = useUIStore((state) => state.chatPresence);
    const wanted = presence !== 'classic' && !pinned && !miniChat && !isMobile && mascotModesAvailable();
    const [failed, setFailed] = React.useState(false);
    const keepClassic = React.useCallback(() => setFailed(true), []);
    const fetched = useOnDemandComponent(wanted, load, keepClassic);
    const View = wanted ? fetched ?? loaded : null;

    const awaited = wanted && presence === 'stage' && !View && !failed;
    // A download can hang without ever failing. The transcript comes back then, and Stage takes over if it arrives.
    const [overdue, setOverdue] = React.useState(false);
    React.useEffect(() => (awaited ? afterDelay(COVER_LIMIT_MS, () => setOverdue(true)) : undefined), [awaited]);
    useStagePresence(awaited && !overdue, props.onStage);

    return View ? <View {...props} /> : null;
};
