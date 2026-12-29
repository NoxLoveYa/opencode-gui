import React from 'react';

const LOCK_PREFIX = 'openchamber-mascot-voice:';

export const useVoiceSeat = (sessionId: string | null): boolean => {
    const [seated, setSeated] = React.useState<string | null>(null);

    React.useEffect(() => {
        if (!sessionId) return;
        const locks = navigator.locks;
        if (!locks) {
            setSeated(sessionId);
            return () => setSeated(null);
        }
        let live = true;
        let asking = false;
        let release: (() => void) | null = null;
        const sit = (steal: boolean) => {
            if (asking || release) return;
            asking = true;
            void locks.request(`${LOCK_PREFIX}${sessionId}`, steal ? { steal } : { ifAvailable: true }, (lock) => {
                asking = false;
                if (!lock || !live) return;
                return new Promise<void>((resolve) => {
                    release = resolve;
                    setSeated(sessionId);
                });
            }).catch(() => {
                asking = false;
                release = null;
                if (live) setSeated(null);
            });
        };
        const take = () => sit(true);
        window.addEventListener('focus', take);
        sit(document.hasFocus());
        return () => {
            live = false;
            window.removeEventListener('focus', take);
            release?.();
            setSeated(null);
        };
    }, [sessionId]);

    return sessionId !== null && seated === sessionId;
};
