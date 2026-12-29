import type { MascotId } from '../../index';
import { decodeMascot } from './format';
import type { BakedMascot } from './types';

const FILES = {
  claude: new URL('../../assets/claude.bin', import.meta.url).href,
  astra: new URL('../../assets/astra.bin', import.meta.url).href,
  whale: new URL('../../assets/whale.bin', import.meta.url).href,
} satisfies { [K in MascotId]: string };

export interface LoadedMascot {
  data: BakedMascot;
  bitmaps: ImageBitmap[];
}

async function loadMascot(id: MascotId, signal: AbortSignal): Promise<LoadedMascot> {
  const response = await fetch(FILES[id], { signal });
  if (!response.ok || !response.body) throw new Error(`the file of ${id} answered ${response.status}`);
  const buffer = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const data = decodeMascot(buffer, id);
  const bitmaps = await Promise.all(data.maps.map(({ webp }) => createImageBitmap(
    new Blob([new Uint8Array(webp)], { type: 'image/webp' }),
    { imageOrientation: 'flipY', colorSpaceConversion: 'none' },
  )));
  return { data, bitmaps };
}

export function releaseMascot({ bitmaps }: LoadedMascot): void {
  for (const bitmap of bitmaps) bitmap.close();
}

export function createStock() {
  const abort = new AbortController();
  const ready = new Map<MascotId, Promise<LoadedMascot>>();

  const release = (waiting: Promise<LoadedMascot>) => {
    void waiting.then(releaseMascot, () => undefined);
  };

  function prepare(id: MascotId): Promise<LoadedMascot> {
    const known = ready.get(id);
    if (known) return known;
    for (const other of [...ready.keys()].slice(0, -1)) {
      const old = ready.get(other);
      ready.delete(other);
      if (old) release(old);
    }
    const waiting = loadMascot(id, abort.signal);
    ready.set(id, waiting);
    void waiting.catch(() => {
      if (ready.get(id) === waiting) ready.delete(id);
    });
    return waiting;
  }

  return {
    prepare,
    take(id: MascotId): Promise<LoadedMascot> {
      const waiting = prepare(id);
      ready.delete(id);
      return waiting;
    },
    dispose() {
      abort.abort();
      for (const waiting of ready.values()) release(waiting);
      ready.clear();
    },
  };
}
