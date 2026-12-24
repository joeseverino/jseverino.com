import fs from 'node:fs';
import path from 'node:path';

// Every file under a directory, by its path from it. fs.globSync would skip the dot directories
// (.well-known/).
export const filesUnder = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));
