import { create } from 'zustand';

export const useMascotVoiceOwner = create<{ readsSession: string | null }>(() => ({ readsSession: null }));
