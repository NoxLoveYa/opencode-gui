import { existsSync } from 'node:fs';
import path from 'node:path';

export function findSource(given) {
  const source = path.resolve(given ?? process.env.MASCOT_SOURCE ?? 'C:/Models-backup/deepseek-mascott/threejs/src');
  if (existsSync(path.join(source, 'characters'))) return source;
  console.error(`no characters in ${source}: give the source folder, or set MASCOT_SOURCE to it`);
  process.exit(1);
}