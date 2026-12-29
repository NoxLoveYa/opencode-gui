import type { MascotAct, MascotId, MascotMood } from '@openchamber/mascots';

export type ChatPresence = 'classic' | 'companion' | 'stage';
export type DefaultMascot = MascotId | 'none';

/** Something to read rather than hear, shown beside her in Stage. */
export interface MascotBoardItem {
  id: string;
  messageId: string;
  kind: 'code' | 'table' | 'list' | 'image' | 'diagram';
  title: string;
  /** The exact markdown slice of the reply. */
  markdown: string;
}

/** One short thing she says. */
export interface MascotBeat {
  id: string;
  /** Null for lines about the state of the session. */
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
