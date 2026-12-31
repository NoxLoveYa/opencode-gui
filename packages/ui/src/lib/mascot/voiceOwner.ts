import { create } from 'zustand';

export const useMascotVoiceOwner = create<{ readsSession: string | null; characterSession: string | null }>(() => ({
    readsSession: null,
    characterSession: null,
}));
