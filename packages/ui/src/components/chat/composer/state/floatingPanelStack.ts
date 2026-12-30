import {
    publishFloatingPanelClearance,
    readFloatingPanelTailReserve,
    withdrawFloatingPanelClearance,
    type FloatingPanelClearance,
} from './composerInsetReaders';

interface ColumnPanels {
    stack: FloatingPanelClearance[];
    dock: number;
    watchers: Set<(height: number) => void>;
}

interface HeldClearance {
    set: (value: FloatingPanelClearance) => void;
    release: () => void;
}

const columns = new WeakMap<HTMLElement, ColumnPanels>();

const panelsOf = (column: HTMLElement): ColumnPanels => {
    const panels = columns.get(column) ?? { stack: [], dock: 0, watchers: new Set() };
    columns.set(column, panels);
    return panels;
};

const publish = (column: HTMLElement, { stack, dock, watchers }: ColumnPanels) => {
    const top = stack.at(-1);
    watchers.forEach((watch) => watch(top?.clearance ?? 0));
    if (!top && dock === 0) {
        if (watchers.size === 0) columns.delete(column);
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
            Object.assign(entry, value);
            if (panels.stack.at(-1) === entry) publish(column, panels);
        },
        release: () => {
            const index = panels.stack.indexOf(entry);
            if (index === -1) return;
            const active = index === panels.stack.length - 1;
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
    watch(panels.stack.at(-1)?.clearance ?? 0);
    return () => {
        panels.watchers.delete(watch);
    };
};