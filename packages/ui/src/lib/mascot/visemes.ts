import type { MascotViewOptions } from '@openchamber/mascots';

export type MouthFrame = ReturnType<MascotViewOptions['mouth']>;
type Visemes = MouthFrame['shapes'];
type Vowel = keyof Visemes;

export const mouthFrame = (visemes: Visemes, talking: boolean): MouthFrame => ({ shapes: visemes, talking });

const LETTERS = new Map<string, readonly [Vowel, number]>([
    ['a', ['aa', 0.75]], ['e', ['ee', 0.6]], ['i', ['ih', 0.65]], ['y', ['ih', 0.5]], ['o', ['oh', 0.75]],
    ['u', ['ou', 0.7]], ['w', ['ou', 0.6]], ['r', ['oh', 0.3]], ['l', ['ih', 0.35]], ['h', ['aa', 0.3]],
]);
const CLOSED_LIPS = new Set(['m', 'b', 'p']);
const VOWELS: readonly Vowel[] = ['aa', 'ih', 'ou', 'ee', 'oh'];

const openingOfLetter = (letter: string): Visemes => {
    if (CLOSED_LIPS.has(letter)) return {};
    const known = LETTERS.get(letter);
    if (known) return { [known[0]]: known[1] };
    if (/[a-z]/.test(letter)) return { ih: 0.28 };
    return { [VOWELS[(letter.codePointAt(0) ?? 0) % VOWELS.length]]: 0.55 };
};

export const letterMouth = (word: string, elapsedMs: number, durationMs: number): Visemes => {
    const letters = [...word.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '')];
    if (letters.length === 0 || elapsedMs > durationMs) return {};
    return openingOfLetter(letters[Math.min(letters.length - 1, Math.floor((elapsedMs / durationMs) * letters.length))]);
};

export const levelMouth = (level: number, seconds: number): Visemes => {
    const open = Math.min(1, level);
    const round = (Math.sin(seconds * 9) + 1) / 2;
    return { aa: open * (1 - round * 0.5), oh: open * round * 0.6, ih: open * 0.15 };
};

export const babbleMouth = (seconds: number): Visemes => levelMouth(0.35 + 0.3 * Math.abs(Math.sin(seconds * 14)), seconds);
