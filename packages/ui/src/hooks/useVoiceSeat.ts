import React from 'react';

import { afterDelay } from '@/lib/timing/afterDelay';

const NAME_PREFIX = 'openchamber-mascot-voice:';
const ANSWER_MS = 250;

type Sit = (seated: boolean) => void;

const seatByLock = (locks: LockManager, name: string, sit: Sit): (() => void) => {
    let live = true;
    let asking = false;
    let release: (() => void) | null = null;
    const take = (steal: boolean) => {
        if (asking || release) return;
        asking = true;
        void locks.request(name, steal ? { steal } : { ifAvailable: true }, (lock) => {
            asking = false;
            if (!lock || !live) return;
            return new Promise<void>((resolve) => {
                release = resolve;
                sit(true);
            });
        }).catch(() => {
            asking = false;
            release = null;
            if (live) sit(false);
        });
    };
    const focused = () => take(true);
    window.addEventListener('focus', focused);
    take(document.hasFocus());
    return () => {
        live = false;
        window.removeEventListener('focus', focused);
        release?.();
    };
};

interface SeatMessage {
    type: 'ask' | 'take' | 'leave';
    since: number;
    id: string;
}

const seatByChannel = (name: string, sit: Sit): (() => void) => {
    const channel = new BroadcastChannel(name);
    const id = Math.random().toString(36).slice(2);
    let since = 0;
    let latest = 0;
    let seated = false;
    let stopWaiting: (() => void) | null = null;
    const say = (type: SeatMessage['type']) => channel.postMessage({ type, since, id } satisfies SeatMessage);
    const settle = (next: boolean) => {
        stopWaiting?.();
        stopWaiting = null;
        if (seated === next) return;
        seated = next;
        sit(next);
    };
    const take = (at: number) => {
        since = at;
        settle(true);
        say('take');
    };
    const focused = () => take(Math.max(Date.now(), latest + 1));
    const join = () => {
        if (document.hasFocus()) {
            focused();
            return;
        }
        say('ask');
        stopWaiting = afterDelay(ANSWER_MS, () => take(since));
    };
    const hidden = () => {
        if (seated) say('leave');
        settle(false);
    };
    const shown = (event: PageTransitionEvent) => {
        if (event.persisted) join();
    };
    channel.onmessage = ({ data }: MessageEvent<SeatMessage>) => {
        latest = Math.max(latest, data.since);
        if (data.type === 'ask') {
            if (seated) say('take');
        } else if (data.type === 'leave') {
            if (!seated) take(since);
        } else if (data.since > since || (data.since === since && data.id > id)) {
            settle(false);
        } else if (seated) {
            say('take');
        }
    };
    window.addEventListener('focus', focused);
    window.addEventListener('pagehide', hidden);
    window.addEventListener('pageshow', shown);
    join();
    return () => {
        window.removeEventListener('focus', focused);
        window.removeEventListener('pagehide', hidden);
        window.removeEventListener('pageshow', shown);
        if (seated) say('leave');
        stopWaiting?.();
        channel.close();
    };
};

export const canShareVoiceSeat = (): boolean => Boolean(navigator.locks) || Boolean(globalThis.BroadcastChannel);

export const useVoiceSeat = (sessionId: string | null): boolean => {
    const [seated, setSeated] = React.useState<string | null>(null);

    React.useEffect(() => {
        if (!sessionId || !canShareVoiceSeat()) return;
        const name = `${NAME_PREFIX}${sessionId}`;
        const sit: Sit = (next) => setSeated(next ? sessionId : null);
        const leave = navigator.locks ? seatByLock(navigator.locks, name, sit) : seatByChannel(name, sit);
        return () => {
            leave();
            setSeated(null);
        };
    }, [sessionId]);

    return sessionId !== null && seated === sessionId;
};
