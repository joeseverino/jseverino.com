import { spawnSync } from 'node:child_process';
import { siteRoot } from '../../../src/lib/site-root.ts';

// One `site` invocation with no terminal, as an agent or CI runs it. An undefined value in env
// unsets the variable.
export const site = (args: string[], env: NodeJS.ProcessEnv = {}) =>
  spawnSync(process.execPath, ['bin/site.ts', ...args], {
    cwd: siteRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  });
