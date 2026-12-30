import type { MascotId } from '@openchamber/mascots';

interface Source {
  name: string;
  url: string;
}

interface MascotCredit {
  id: MascotId;
  artists: readonly Source[];
  licence?: Source;
}

const ZIPZIPPIPE: Source = { name: 'ZipZipPipe', url: 'https://www.pixiv.net/artworks/148186519' };

export const MASCOT_CREDITS: readonly MascotCredit[] = [
  { id: 'claude', artists: [ZIPZIPPIPE] },
  { id: 'astra', artists: [ZIPZIPPIPE] },
  {
    id: 'whale',
    artists: [{ name: '上善无形', url: 'https://www.pixiv.net/users/62155430' }, ZIPZIPPIPE],
    licence: { name: 'CC BY-NC-SA 4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
  },
];
