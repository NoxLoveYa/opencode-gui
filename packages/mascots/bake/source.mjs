import { existsSync } from 'node:fs';
import path from 'node:path';

export function findSource(given) {
  const named = given ?? process.env.MASCOT_SOURCE;
  const source = named ? path.resolve(named) : null;
  if (source && existsSync(path.join(source, 'characters'))) return source;
  console.error(`${source ? `no characters in ${source}` : 'no model source'}: give the folder that holds characters/, or set MASCOT_SOURCE to it`);
  process.exit(1);
}