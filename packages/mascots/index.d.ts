export type MascotId = 'claude' | 'astra' | 'whale';

export type MascotAct =
  | 'idle' | 'wait' | 'hello' | 'listen' | 'think' | 'work' | 'talk' | 'talkBoth'
  | 'explain' | 'heart' | 'present' | 'ask' | 'worry' | 'happy';

export type MascotMood = 'idle' | 'thinking' | 'working' | 'asking' | 'permission' | 'error' | 'answering' | 'done';

export type Visemes = Partial<Record<'aa' | 'ih' | 'ou' | 'ee' | 'oh', number>>;

export interface MascotLayout {
  kind: 'off' | 'companion' | 'bust' | 'stage';
  width: number;
  height: number;
  scale: number;
  x: number;
  home?: number;
  crown: number;
  board?: { x: number; y: number } | null;
  hint?: number;
}

export type MascotStatus =
  | { state: 'loading'; id: MascotId }
  | { state: 'shown'; id: MascotId; ms: number }
  | { state: 'empty' }
  | { state: 'suspended' }
  | { state: 'failed'; error: Error };

export interface MascotViewOptions {
  moves: () => boolean;
  mouth: (dt: number) => { visemes: Visemes; talking: boolean };
  onStatus: (status: MascotStatus) => void;
}

export interface MascotView {
  want(id: MascotId | null): void;
  prepare(id: MascotId): void;
  setLayout(layout: MascotLayout): void;
  cover(on: boolean): void;
  mood(mood: MascotMood): void;
  act(act: MascotAct): void;
  look(x: number, y: number): void;
  dispose(): void;
}

export function createMascotView(canvas: HTMLCanvasElement, options: MascotViewOptions): MascotView;
