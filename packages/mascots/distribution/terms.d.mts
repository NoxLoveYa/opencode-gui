import type { Plugin } from 'vite';

export const TERMS_FILE: string;
export function isModelFile(file: string): boolean;
export function assertTerms(dir: string): string[];
export function mascotTerms(): Plugin;
export function withoutMascots(): Plugin;
