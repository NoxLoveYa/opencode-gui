import React from 'react';
import type { MascotId } from '@openchamber/mascots';

import { prefersReducedMotion } from '@/lib/layoutAnimation';
import { afterDelay } from '@/lib/timing/afterDelay';

const COVER_MS = 420;

export const useTranscriptCovers = (open: boolean): boolean => {
    const [covered, setCovered] = React.useState(open);
    React.useEffect(() => {
        if (open) return afterDelay(prefersReducedMotion() ? 0 : COVER_MS, () => setCovered(true));
        setCovered(false);
    }, [open]);
    return open && covered;
};

export const useStagePresence = (standsOnStage: boolean, onStage: (onStage: boolean) => void): void => {
    React.useLayoutEffect(() => {
        if (!standsOnStage) return;
        onStage(true);
        return () => onStage(false);
    }, [standsOnStage, onStage]);
};

export const useSceneMark = (layerRef: React.RefObject<HTMLElement | null>, mascot: MascotId | null): void => {
    React.useLayoutEffect(() => {
        const frame = layerRef.current?.closest('.oc-chat-frame');
        if (!mascot || !frame) return;
        frame.setAttribute('data-mascot-scene', mascot);
        return () => frame.removeAttribute('data-mascot-scene');
    }, [layerRef, mascot]);
};
