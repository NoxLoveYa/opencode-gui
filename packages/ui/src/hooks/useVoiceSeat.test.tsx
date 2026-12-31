import { afterEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { canShareVoiceSeat, useVoiceSeat } from './useVoiceSeat';

type Grant = (lock: Lock | null) => Promise<void> | void;

const sharedLocks = () => {
    let holder: ((reason: Error) => void) | null = null;
    const line: Array<() => void> = [];
    return {
        request: (name: string, options: LockOptions, grant: Grant) => new Promise<void>((resolve, reject) => {
            const hold = () => {
                holder = reject;
                void Promise.resolve(grant({ name, mode: 'exclusive' })).then(() => {
                    if (holder === reject) {
                        holder = null;
                        line.shift()?.();
                    }
                    resolve();
                });
            };
            queueMicrotask(() => {
                if (options.signal?.aborted) return reject(new Error('aborted'));
                if (options.steal) {
                    const robbed = holder;
                    hold();
                    robbed?.(new Error('stolen'));
                    return;
                }
                if (!holder) return hold();
                if (options.ifAvailable) return resolve(grant(null));
                line.push(hold);
                options.signal?.addEventListener('abort', () => {
                    const at = line.indexOf(hold);
                    if (at === -1) return;
                    line.splice(at, 1);
                    reject(new Error('aborted'));
                });
            });
        }),
    };
};

const originals = new Map<string, PropertyDescriptor | undefined>();

afterEach(() => {
    for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
    }
});

test('only one window voices a session, and it is the one that was focused last', async () => {
    const dom = new Window({ url: 'http://localhost' });
    dom.document.hasFocus = () => false;
    const globals = { window: dom, document: dom.document, navigator: { locks: sharedLocks() }, IS_REACT_ACT_ENVIRONMENT: true };
    for (const [name, value] of Object.entries(globals)) {
        originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    const seats: Record<string, boolean> = {};
    const Seat: React.FC<{ name: string }> = ({ name }) => {
        seats[name] = useVoiceSeat('ses_1');
        return null;
    };
    const mount = async (name: string) => {
        const root = createRoot(document.createElement('div'));
        await act(async () => { root.render(<Seat name={name} />); });
        return root;
    };

    const first = await mount('first');
    const second = await mount('second');
    expect(seats).toEqual({ first: true, second: false });

    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    expect(seats).toEqual({ first: false, second: true });

    // The window that gave it up gets it back when the holder leaves, without being focused.
    await act(async () => { second.unmount(); });
    expect(seats.first).toBe(true);

    const third = await mount('third');
    expect([seats.first, seats.third]).toEqual([true, false]);
    await act(async () => { first.unmount(); });
    expect(seats.third).toBe(true);
    await act(async () => { third.unmount(); });
});

// A page served over plain HTTP has no Web Locks: two windows could not agree, so neither has her voice.
test('no window has the seat without Web Locks', async () => {
    const dom = new Window({ url: 'http://localhost' });
    dom.document.hasFocus = () => true;
    const globals = { window: dom, document: dom.document, navigator: {}, IS_REACT_ACT_ENVIRONMENT: true };
    for (const [name, value] of Object.entries(globals)) {
        originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
    let seated: boolean | undefined;
    const Seat: React.FC = () => {
        seated = useVoiceSeat('ses_1');
        return null;
    };
    const root = createRoot(document.createElement('div'));
    await act(async () => { root.render(<Seat />); });
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    expect([canShareVoiceSeat(), seated]).toEqual([false, false]);
    await act(async () => { root.unmount(); });
});
