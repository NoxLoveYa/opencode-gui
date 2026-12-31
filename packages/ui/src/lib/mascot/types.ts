import type { MascotAct, MascotId, MascotMood } from '@openchamber/mascots';
import type { ToolPart } from '@/lib/opencode/model';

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
  /** The call of a `page` item, which may belong to an earlier turn. */
  part?: ToolPart;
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
