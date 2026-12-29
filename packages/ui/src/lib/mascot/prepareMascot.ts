import type { MascotId } from '@openchamber/mascots';

import { useUIStore } from '@/stores/useUIStore';
import { resolveMascot } from './resolveMascot';

type Prepare = (id: MascotId) => void;

let shownPrepare: Prepare | null = null;

export const registerMascotPrepare = (prepare: Prepare): (() => void) => {
    shownPrepare = prepare;
    return () => {
        if (shownPrepare === prepare) shownPrepare = null;
    };
};

export const prepareMascotOf = (model: { providerID: string; modelID: string } | undefined): void => {
    if (!shownPrepare || !model) return;
    const id = resolveMascot(model.providerID, model.modelID, useUIStore.getState().defaultMascot);
    if (id) shownPrepare(id);
};