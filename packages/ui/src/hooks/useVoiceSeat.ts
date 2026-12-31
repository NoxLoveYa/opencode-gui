import React from 'react';

const NAME_PREFIX = 'openchamber-mascot-voice:';

type Sit = (seated: boolean) => void;

// One window at a time holds the seat of a session. The others wait in line for it, and a window that takes the
// focus takes the seat.
const seatByLock = (locks: LockManager, name: string, sit: Sit): (() => void) => {
    let live = true;
    let stealing = false;
    let release: (() => void) | null = null;
    let waiting: AbortController | null = null;
    // Only the newest request speaks for this window.
    let newest = 0;
    const take = (steal: boolean) => {
        const mine = ++newest;
        waiting?.abort();
        waiting = steal ? null : new AbortController();
        stealing = steal;
        void locks.request(name, waiting ? { signal: waiting.signal } : { steal }, (lock) => {
            if (!lock || !live || mine !== newest) return;
            stealing = false;
            return new Promise<void>((resolve) => {
                release = resolve;
                sit(true);
            });
        }).catch(() => {
            if (!live || mine !== newest) return;
            stealing = false;
            // Another window took the seat: wait in line again. A request that was never granted is given up.
            if (!release) return;
            release();
            release = null;
            sit(false);
            take(false);
        });
    };
    const focused = () => {
        if (!release && !stealing) take(true);
    };
    window.addEventListener('focus', focused);
    take(document.hasFocus());
    return () => {
        live = false;
        window.removeEventListener('focus', focused);
        waiting?.abort();
        release?.();
    };
};

/** Without Web Locks, as on a page served over plain HTTP, two windows cannot agree: she is captions only. */
export const canShareVoiceSeat = (): boolean => Boolean(navigator.locks);

export const useVoiceSeat = (sessionId: string | null): boolean => {
    const [seated, setSeated] = React.useState<string | null>(null);

    React.useEffect(() => {
        if (!sessionId || !canShareVoiceSeat()) return;
        const name = `${NAME_PREFIX}${sessionId}`;
        const sit: Sit = (next) => setSeated(next ? sessionId : null);
        const leave = seatByLock(navigator.locks, name, sit);
        return () => {
            leave();
            setSeated(null);
        };
    }, [sessionId]);

    return sessionId !== null && seated === sessionId;
};
