import { afterEach, expect, spyOn, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { useVoiceSeat } from './useVoiceSeat';

type Grant = (lock: Lock | null) => Promise<void> | void;

const sharedLocks = () => {
    let holder: ((reason: Error) => void) | null = null;
    return {
        request: (name: string, options: LockOptions, grant: Grant) => new Promise<void>((resolve, reject) => {
            queueMicrotask(() => {
                if (holder && !options.steal) return resolve(grant(null));
                holder?.(new Error('stolen'));
                holder = reject;
                void Promise.resolve(grant({ name, mode: 'exclusive' })).then(() => {
                    if (holder === reject) holder = null;
                    resolve();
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

    await act(async () => { second.unmount(); });
    await act(async () => { window.dispatchEvent(new window.Event('focus')); });
    expect(seats.first).toBe(true);
    await act(async () => { first.unmount(); });
});

// A page served over plain HTTP has no Web Locks: two windows, each with its own focus, share only a channel.
test('only one window voices a session without Web Locks, and it is the one that was focused last', async () => {
    type Message = { type: 'ask' | 'take' | 'leave'; since: number; id: string };
    const open = new Set<FakeChannel>();
    class FakeChannel {
        onmessage: ((event: { data: Message }) => void) | null = null;
        constructor(readonly name: string) { open.add(this); }
        postMessage(data: Message) {
            for (const other of open) {
                if (other !== this && other.name === this.name) queueMicrotask(() => { if (open.has(other)) other.onmessage?.({ data }); });
            }
        }
        close() { open.delete(this); }
    }
    const window_ = (focused: boolean) => {
        const dom = new Window({ url: 'http://localhost' });
        dom.document.hasFocus = () => focused;
        return dom;
    };
    const enter = (dom: Window) => {
        const globals = { window: dom, document: dom.document, navigator: {}, BroadcastChannel: FakeChannel, IS_REACT_ACT_ENVIRONMENT: true };
        for (const [name, value] of Object.entries(globals)) {
            if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
            Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
        }
    };
    const seats: Record<string, boolean> = {};
    const Seat: React.FC<{ name: string }> = ({ name }) => {
        seats[name] = useVoiceSeat('ses_1');
        return null;
    };
    const mount = async (name: string, dom: Window) => {
        enter(dom);
        const root = createRoot(document.createElement('div'));
        await act(async () => { root.render(<Seat name={name} />); });
        return root;
    };

    // Claims are ordered by time, and real windows never take the focus within one millisecond.
    let now = 1;
    const clock = spyOn(Date, 'now').mockImplementation(() => now++);
    const firstWindow = window_(true);
    const secondWindow = window_(true);
    const first = await mount('first', firstWindow);
    expect(seats).toEqual({ first: true });

    const second = await mount('second', secondWindow);
    expect(seats).toEqual({ first: false, second: true });

    await act(async () => { firstWindow.dispatchEvent(new firstWindow.Event('focus')); });
    expect(seats).toEqual({ first: true, second: false });

    await act(async () => { first.unmount(); });
    expect(seats.second).toBe(true);
    await act(async () => { second.unmount(); });
    clock.mockRestore();
});
