import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The runner gives each spec file a process of its own, so its directories go when it exits. A
// before() hook's own after() would run as soon as that hook ends.
const scratch = new DisposableStack();
process.once('exit', () => scratch.dispose());

export const tempDir = (prefix: string): string => scratch.use(fs.mkdtempDisposableSync(path.join(fs.realpathSync(os.tmpdir()), prefix))).path;

export function write(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
