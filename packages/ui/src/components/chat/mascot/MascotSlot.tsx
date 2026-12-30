import React from 'react';

import { useChatSurfaceMode } from '@/components/chat/useChatSurfaceMode';
import { useOnDemandComponent } from '@/hooks/useOnDemandComponent';
import { useStagePresence } from '@/hooks/useStageTranscript';
import { useDeviceInfo } from '@/lib/device';
import { mascotModesAvailable } from '@/lib/mascot/presence';
import { useUIStore } from '@/stores/useUIStore';
import type { MascotColumnProps } from './MascotColumn';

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
    useStagePresence(awaited, props.onStage);

    return View ? <View {...props} /> : null;
};
