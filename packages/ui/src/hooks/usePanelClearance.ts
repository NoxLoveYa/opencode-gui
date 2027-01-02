import React from 'react';
import { holdPanelClearance, readPanelTailReserve } from '@/components/chat/composer/state/floatingPanelStack';

export function usePanelClearance(panelRef: React.RefObject<HTMLDivElement | null>, holdReserve: boolean) {
    const holdReserveRef = React.useRef(holdReserve);
    holdReserveRef.current = holdReserve;

    React.useLayoutEffect(() => {
        const panel = panelRef.current;
        const column = panel?.closest<HTMLElement>('[data-composer-bound]');
        if (!panel || !column) return;
        const held = holdPanelClearance(column);
        let reserve = holdReserveRef.current ? readPanelTailReserve(column) : 0;
        const update = () => {
            const gap = Number.parseFloat(getComputedStyle(panel).marginBottom) || 0;
            const height = panel.getBoundingClientRect().height;
            const clearance = height > 0 ? Math.ceil(height + gap) : 0;
            reserve = holdReserveRef.current ? Math.max(reserve, clearance) : clearance;
            held.set({ clearance, tailReserve: reserve });
        };
        update();
        const observer = globalThis.ResizeObserver ? new ResizeObserver(update) : null;
        observer?.observe(panel, { box: 'border-box' });
        return () => {
            observer?.disconnect();
            held.release();
        };
    }, [panelRef]);
}
