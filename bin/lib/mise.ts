// The repository's mise tasks, as `mise tasks` reports them.
import path from 'node:path';
import { siteRoot } from '../../src/lib/site-root.ts';
import { runSync } from './run.ts';

export interface MiseTask {
  name: string;
  aliases: string[];
  description: string;
}

// A value mise.toml declares, by its dotted key.
export const miseConfig = (key: string): string => runSync('mise', ['config', 'get', '-f', path.join(siteRoot, 'mise.toml'), key]);

// The tasks `mise tasks` lists; `hidden` adds the gates, which a doc may name as `mise run <gate>`.
export function miseTasks({ hidden = false } = {}): MiseTask[] {
  return JSON.parse(runSync('mise', ['tasks', 'ls', '--json', ...(hidden ? ['--hidden'] : [])], { cwd: siteRoot })) as MiseTask[];
}

// Whether `mise run <name>` names a task: a name, an alias, or a glob matching one.
export function namesTask(name: string, tasks: readonly MiseTask[]): boolean {
  return tasks.some((task) => [task.name, ...task.aliases].some((known) => path.matchesGlob(known, name)));
}
