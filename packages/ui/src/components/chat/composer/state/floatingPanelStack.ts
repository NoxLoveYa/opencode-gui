import {
    publishFloatingPanelClearance,
    readFloatingPanelTailReserve,
    withdrawFloatingPanelClearance,
    type FloatingPanelClearance,
} from './composerInsetReaders';

interface Overlay {
    height: number;
    row: number;
}

type WatchPanel = (height: number, row: number) => void;

interface ColumnPanels {
    stack: FloatingPanelClearance[];
    docks: number[];
    overlays: Overlay[];
    watchers: Set<WatchPanel>;
}

interface HeldClearance {
    set: (value: FloatingPanelClearance) => void;
    release: () => void;
}

const columns = new WeakMap<HTMLElement, ColumnPanels>();

const panelsOf = (column: HTMLElement): ColumnPanels => {
    const panels = columns.get(column) ?? { stack: [], docks: [], overlays: [], watchers: new Set() };
    columns.set(column, panels);
    return panels;
};

const topOf = (stack: readonly FloatingPanelClearance[]): FloatingPanelClearance | undefined =>
    [...stack].reverse().find((entry) => entry.clearance > 0) ?? stack.at(-1);

const sumOf = (heights: readonly number[]): number => heights.reduce((total, height) => total + height, 0);

const highestOf = (overlays: readonly Overlay[]): number => Math.max(0, ...overlays.map((overlay) => overlay.height));

const tellWatcher = ({ stack, overlays }: ColumnPanels, watch: WatchPanel) => {
    const height = Math.max(topOf(stack)?.clearance ?? 0, highestOf(overlays));
    watch(height, height > 0 ? 0 : Math.max(0, ...overlays.map((overlay) => overlay.row)));
};

const publish = (column: HTMLElement, panels: ColumnPanels) => {
    const { stack, docks, overlays, watchers } = panels;
    const top = topOf(stack);
    watchers.forEach((watch) => tellWatcher(panels, watch));
    if (!top && docks.length === 0) {
        if (watchers.size === 0 && overlays.length === 0) columns.delete(column);
        withdrawFloatingPanelClearance(column);
        return;
    }
    const dock = sumOf(docks);
    const overlay = docks.length > 0 ? highestOf(overlays) : 0;
    publishFloatingPanelClearance(column, {
        clearance: Math.max(top?.clearance ?? 0, overlay) + dock,
        tailReserve: Math.max(top?.tailReserve ?? 0, overlay) + dock,
    });
};

export const holdPanelClearance = (column: HTMLElement): HeldClearance => {
    const panels = panelsOf(column);
    const entry = { clearance: 0, tailReserve: 0 };
    panels.stack.push(entry);
    return {
        set: (value) => {
            if (!panels.stack.includes(entry)) return;
            const before = topOf(panels.stack);
            Object.assign(entry, value);
            const top = topOf(panels.stack);
            if (top === entry || top !== before) publish(column, panels);
        },
        release: () => {
            const index = panels.stack.indexOf(entry);
            if (index === -1) return;
            const active = topOf(panels.stack) === entry || index === panels.stack.length - 1;
            panels.stack.splice(index, 1);
            if (active) publish(column, panels);
        },
    };
};

export const readPanelTailReserve = (column: HTMLElement): number =>
    Math.max(0, readFloatingPanelTailReserve(column) - sumOf(columns.get(column)?.docks ?? []));

export const holdDockClearance = (column: HTMLElement, height: number): (() => void) => {
    const panels = panelsOf(column);
    panels.docks.push(height);
    publish(column, panels);
    return () => {
        panels.docks.splice(panels.docks.indexOf(height), 1);
        publish(column, panels);
    };
};

export const watchPanelClearance = (column: HTMLElement, watch: WatchPanel): (() => void) => {
    const panels = panelsOf(column);
    panels.watchers.add(watch);
    tellWatcher(panels, watch);
    return () => {
        panels.watchers.delete(watch);
    };
};

export const holdOverlayClearance = (column: HTMLElement) => {
    const panels = panelsOf(column);
    const overlay: Overlay = { height: 0, row: 0 };
    panels.overlays.push(overlay);
    return {
        set: (value: Overlay) => {
            Object.assign(overlay, value);
            publish(column, panels);
        },
        release: () => {
            const index = panels.overlays.indexOf(overlay);
            if (index === -1) return;
            panels.overlays.splice(index, 1);
            publish(column, panels);
        },
    };
};
