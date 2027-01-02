import { chmodSync, closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SqliteOpener } from '../message-search/sqlite.js';
import { OpenChamberControlError } from '../openchamber-control/error.js';

const HEADER_BYTES = 100;

const flush = (path: string, flags: string) => {
  const handle = openSync(path, flags);
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
};

export function keepSnapshot({ directory, path, version, open }: {
  directory: string; path: string; version: number; open: SqliteOpener;
}) {
  const named = (copy: number) => join(directory, `openchamber.v${version}-backup${copy > 1 ? `-${copy}` : ''}.sqlite`);
  const temporary = `${named(1)}.tmp`;
  try {
    const mode = statSync(path).mode & 0o777;
    rmSync(temporary, { force: true });
    closeSync(openSync(temporary, 'wx', mode));
    chmodSync(temporary, mode);
    const reader = open(path);
    try {
      reader.exec('PRAGMA busy_timeout=3000');
      reader.run('VACUUM INTO ?', [temporary]);
    } finally {
      reader.close();
    }
    flush(temporary, 'r+');
    const pages = (file: string) => readFileSync(file).subarray(HEADER_BYTES);
    let copy = 1;
    for (; statSync(named(copy), { throwIfNoEntry: false }); copy += 1) {
      if (pages(named(copy)).equals(pages(temporary))) {
        rmSync(temporary);
        return;
      }
    }
    renameSync(temporary, named(copy));
    if (process.platform !== 'win32') flush(directory, 'r');
    console.log(`[orchestrator] kept a version ${version} snapshot before the upgrade: ${named(copy)}`);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      console.warn(`[orchestrator] could not remove ${temporary}`);
    }
    const reason = error instanceof Error ? error.message : String(error);
    const message = `OpenChamber history was not upgraded because its version ${version} backup could not be written: ${reason}`;
    console.error(`[orchestrator] ${message}. ${path} is unchanged; Watch, Lead history and Squads stay unavailable. Free disk space or fix the rights on ${directory}, then restart.`);
    throw new OpenChamberControlError(message, 503);
  }
}
