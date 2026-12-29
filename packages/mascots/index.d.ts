export type MascotId = 'claude' | 'astra' | 'whale';

export type MascotAct =
  | 'idle' | 'wait' | 'hello' | 'listen' | 'think' | 'work' | 'talk' | 'talkBoth'
  | 'explain' | 'heart' | 'present' | 'ask' | 'worry' | 'happy';

export type MascotMood = 'idle' | 'thinking' | 'working' | 'asking' | 'permission' | 'error' | 'answering' | 'done';

export type MouthShapes = Partial<Record<'aa' | 'ih' | 'ou' | 'ee' | 'oh', number>>;

export interface MascotLayout {
  kind: 'off' | 'companion' | 'bust' | 'stage';
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  /** Pixels per metre where she stands. */
  scale: number;
  /** Where she stands, pixels from the left. */
  x: number;
  /** Where she stands when the board is empty. */
  home?: number;
  /** Top of her hair, pixels from the top. */
  crown: number;
  /** Middle of the board she presents, pixels. */
  board?: { x: number; y: number } | null;
}

export type MascotStatus =
  | { state: 'loading'; id: MascotId }
  | { state: 'shown'; id: MascotId; ms: number }
  | { state: 'empty' }
  | { state: 'suspended' }
  | { state: 'failed'; error: Error };

export interface MascotViewOptions {
  /** Read every frame. False when the user asks for reduced motion. */
  moves: () => boolean;
  /** Pulled once per frame, only while she is drawn. */
  mouth: (dt: number) => { shapes: MouthShapes; talking: boolean };
  onStatus: (status: MascotStatus) => void;
}

export interface MascotView {
  /** Swaps to this mascot; null lets her leave. */
  want(id: MascotId | null): void;
  /** Fetches her files ahead of a likely swap. */
  prepare(id: MascotId): void;
  setLayout(layout: MascotLayout): void;
  /** Something opaque lies over the canvas: stop drawing. */
  cover(on: boolean): void;
  mood(mood: MascotMood): void;
  act(act: MascotAct): void;
  /** Pointer place, -1 to 1 on each axis. */
  look(x: number, y: number): void;
  dispose(): void;
}

/** Throws when the browser refuses WebGL. */
export function createMascotView(canvas: HTMLCanvasElement, options: MascotViewOptions): MascotView;
