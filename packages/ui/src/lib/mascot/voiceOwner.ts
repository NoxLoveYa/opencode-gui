import { create } from 'zustand';

// Written by the character, read by auto read-aloud, which Classic runs without any of her code.
export const useMascotVoiceOwner = create<{ readsSession: string | null; characterSession: string | null }>(() => ({
    // The session whose replies she says.
    readsSession: null,
    // The session she is shown in: nothing of it is read on its own while the window is hidden.
    characterSession: null,
}));
