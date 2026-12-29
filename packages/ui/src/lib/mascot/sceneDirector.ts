import { buildScene, type SceneInput } from './scene';
import type { MascotScene } from './types';

const WAITING = /^(?:question|permission|page|retry):/;

export const EMPTY_SCENE: MascotScene = { mood: 'idle', beats: [], board: [] };

const askedAt = ({ records }: SceneInput): number =>
    records.filter(({ info }) => info.role === 'user' && !info.pending).at(-1)?.info.time.created ?? 0;

export const createSceneDirector = () => {
    const heard = new Set<string>();
    let newest: number | null = null;
    return (input: SceneInput): MascotScene => {
        const scene = buildScene(input);
        const asked = askedAt(input);
        if (newest === null || asked < newest) {
            for (const beat of scene.beats) if (!WAITING.test(beat.id)) heard.add(beat.id);
        }
        newest = Math.max(newest ?? 0, asked);
        return {
            ...scene,
            beats: scene.beats.map((beat) => (heard.has(beat.id) ? { ...beat, recalled: true } : beat)),
        };
    };
};
