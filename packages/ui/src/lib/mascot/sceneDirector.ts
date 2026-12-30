import { shallow } from 'zustand/shallow';

import { createReplyReader } from './replyScript';
import { buildScene, type SceneInput } from './scene';
import type { MascotBeat, MascotScene } from './types';

const WAITING = /^(?:question|permission|page|retry):/;

export const EMPTY_SCENE: MascotScene = { mood: 'idle', beats: [], board: [] };

const askedAt = ({ records }: SceneInput): number =>
    records.filter(({ info }) => info.role === 'user' && !info.pending).at(-1)?.info.time.created ?? 0;

const sameItems = <Item extends object>(left: readonly Item[], right: readonly Item[]): boolean =>
    left.length === right.length && left.every((item, at) => shallow(item, right[at]));

export const createSceneDirector = () => {
    const heard = new Set<string>();
    const read = createReplyReader();
    let newest: number | null = null;
    let shown = EMPTY_SCENE;
    return (input: SceneInput): MascotScene => {
        const scene = buildScene({ read, ...input });
        const asked = askedAt(input);
        if (newest === null || asked < newest) {
            for (const beat of scene.beats) if (!WAITING.test(beat.id)) heard.add(beat.id);
        }
        newest = Math.max(newest ?? 0, asked);
        const beats = scene.beats.map((beat): MascotBeat => (heard.has(beat.id) ? { ...beat, recalled: true } : beat));
        shown = {
            mood: scene.mood,
            beats: sameItems(shown.beats, beats) ? shown.beats : beats,
            board: sameItems(shown.board, scene.board) ? shown.board : scene.board,
        };
        return shown;
    };
};
