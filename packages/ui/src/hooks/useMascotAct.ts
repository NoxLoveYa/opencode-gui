import React from 'react';
import type { MascotAct, MascotId, MascotMood } from '@openchamber/mascots';

import { prefersReducedMotion } from '@/lib/layoutAnimation';
import { afterDelay } from '@/lib/timing/afterDelay';

const ENTRANCE_MS = 1450;
const CALM_ENTRANCE_MS = 300;
const HELLO_MS = 2400;
const HAPPY_MS = 3200;
const LISTEN_MS = 4000;

const OWN = {
    idle: 'wait', thinking: 'think', working: 'work', asking: 'ask', permission: 'ask', error: 'worry', answering: 'wait', done: 'wait',
} as const satisfies Record<MascotMood, MascotAct>;

const ENDED: ReadonlySet<MascotMood> = new Set(['done', 'idle']);

export const useMascotAct = (
    layerRef: React.RefObject<HTMLElement | null>,
    { mood, spoken, arrived }: { mood: MascotMood; spoken: MascotAct | null; arrived: MascotId | null },
): MascotAct => {
    const [gesture, setGesture] = React.useState<'hello' | 'happy' | 'listen' | null>(null);

    React.useEffect(() => {
        if (!arrived) return;
        let stop = afterDelay(prefersReducedMotion() ? CALM_ENTRANCE_MS : ENTRANCE_MS, () => {
            setGesture('hello');
            stop = afterDelay(HELLO_MS, () => setGesture(null));
        });
        return () => {
            stop();
            setGesture(null);
        };
    }, [arrived]);

    const moodBefore = React.useRef(mood);
    React.useEffect(() => {
        const before = moodBefore.current;
        moodBefore.current = mood;
        if (mood !== 'done' || ENDED.has(before)) return;
        setGesture('happy');
        const stop = afterDelay(HAPPY_MS, () => setGesture(null));
        return () => {
            stop();
            setGesture(null);
        };
    }, [mood]);

    const listens = ENDED.has(mood);
    React.useEffect(() => {
        const column = layerRef.current?.parentElement;
        if (!listens || !column) return;
        let stop = () => {};
        const hear = () => {
            stop();
            setGesture((current) => current ?? 'listen');
            stop = afterDelay(LISTEN_MS, () => setGesture((current) => current === 'listen' ? null : current));
        };
        column.addEventListener('input', hear, { passive: true });
        return () => {
            stop();
            column.removeEventListener('input', hear);
        };
    }, [layerRef, listens]);

    return spoken ?? gesture ?? OWN[mood];
};