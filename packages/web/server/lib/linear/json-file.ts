import fs from 'fs';
import path from 'path';
import { writeFileDurableSync } from '../shared/durable-write.js';

export function writeJsonFile<Document extends object>(filePath: string, payload: Document) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileDurableSync(filePath, JSON.stringify(payload, null, 2), { mode: 0o600 });
}
