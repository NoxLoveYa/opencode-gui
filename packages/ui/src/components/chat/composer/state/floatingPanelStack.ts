import {
    publishFloatingPanelClearance,
    readFloatingPanelTailReserve,
    withdrawFloatingPanelClearance,
    type FloatingPanelClearance,
} from './composerInsetReaders';

interface ColumnPanels {
    stack: FloatingPanelClearance[];
    dock: number;
    overlays: { height: number }[];
    watchers: Set<(height: number) => void>;
}

interface HeldClearance {
    set: (value: FloatingPanelClearance) => void;
    release: () => void;
}

const columns = new WeakMap<HTMLElement, ColumnPanels>();

const panelsOf = (column: HTMLElement): ColumnPanels => {
    const panels = columns.get(column) ?? { stack: [], dock: 0, overlays: [], watchers: new Set() };
    columns.set(column, panels);
    return panels;
};

const topOf = (stack: readonly FloatingPanelClearance[]): FloatingPanelClearance | undefined =>
    [...stack].reverse().find((entry) => entry.clearance > 0) ?? stack.at(-1);

const raisedBy = ({ stack, overlays }: ColumnPanels): number =>
    Math.max(topOf(stack)?.clearance ?? 0, ...overlays.map((overlay) => overlay.height));

const tellWatchers = (panels: ColumnPanels) => panels.watchers.forEach((watch) => watch(raisedBy(panels)));

const publish = (column: HTMLElement, panels: ColumnPanels) => {
    const { stack, dock, overlays, watchers } = panels;
    const top = topOf(stack);
    tellWatchers(panels);
    if (!top && dock === 0) {
        if (watchers.size === 0 && overlays.length === 0) columns.delete(column);
        withdrawFloatingPanelClearance(column);
        return;
    }
    publishFloatingPanelClearance(column, {
        clearance: (top?.clearance ?? 0) + dock,
        tailReserve: (top?.tailReserve ?? 0) + dock,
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
    Math.max(0, readFloatingPanelTailReserve(column) - (columns.get(column)?.dock ?? 0));

export const holdDockClearance = (column: HTMLElement, height: number): (() => void) => {
    const panels = panelsOf(column);
    panels.dock += height;
    publish(column, panels);
    return () => {
        panels.dock -= height;
        publish(column, panels);
    };
};

export const watchPanelClearance = (column: HTMLElement, watch: (height: number) => void): (() => void) => {
    const panels = panelsOf(column);
    panels.watchers.add(watch);
    watch(raisedBy(panels));
    return () => {
        panels.watchers.delete(watch);
    };
};

// Something that floats over the transcript without asking it for room, such as the open
// session activity card. The watchers rise above it; the transcript's reserve does not move.
export const holdOverlayClearance = (column: HTMLElement) => {
    const panels = panelsOf(column);
    const overlay = { height: 0 };
    panels.overlays.push(overlay);
    return {
        set: (height: number) => {
            overlay.height = height;
            tellWatchers(panels);
        },
        release: () => {
            const index = panels.overlays.indexOf(overlay);
            if (index === -1) return;
            panels.overlays.splice(index, 1);
            tellWatchers(panels);
        },
    };
};
