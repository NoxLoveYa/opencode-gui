import { create } from 'zustand';

export const useMascotVoiceOwner = create<{ readsReplies: boolean }>(() => ({ readsReplies: false }));
