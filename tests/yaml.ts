import fs from 'node:fs';
import { load } from 'js-yaml';
import { fromRoot } from '../src/lib/site-root.ts';

// A YAML file of the repository, by its path from the root.
export const readYaml = <T>(file: string): T => load(fs.readFileSync(fromRoot(file), 'utf8')) as T;
