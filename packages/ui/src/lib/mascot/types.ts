import type { MascotAct, MascotId, MascotMood } from '@openchamber/mascots';

export type ChatPresence = 'classic' | 'companion' | 'stage';
export type DefaultMascot = MascotId | 'none';

export interface MascotBoardItem {
  id: string;
  messageId: string;
  kind: 'code' | 'table' | 'list' | 'image' | 'diagram' | 'questions' | 'page' | 'error';
  title: string;
  markdown: string;
  asks?: boolean;
  waits?: boolean;
}

export interface MascotBeat {
  id: string;
  messageId: string | null;
  text: string;
  act: MascotAct;
  boardId?: string;
  recalled?: true;
}

export interface MascotScene {
  mood: MascotMood;
  beats: MascotBeat[];
  board: MascotBoardItem[];
}
