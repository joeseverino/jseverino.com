import fs from 'node:fs';
import { fromRoot, siteRoot } from '../../src/lib/site-root.ts';
import { abort, finish } from './lib.ts';

// Definitions come from the stylesheets; usages can live anywhere in src/:
// a var(--x) in an .astro template or a JS string still justifies the token.
const cssFiles = fs.globSync('src/styles/**/*.css', { cwd: siteRoot });
const codeFiles = fs.globSync('src/**/*.{astro,ts}', { cwd: siteRoot });
if (cssFiles.length === 0) abort('check-css', 'no stylesheets under src/styles');

const definitions = Map.groupBy(
  cssFiles.flatMap((file) => {
    const css = fs.readFileSync(fromRoot(file), 'utf8');
    return [...css.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)].map(({ 1: property = '', index }) => ({
      property,
      location: `${file}:${css.slice(0, index).split('\n').length}`,
    }));
  }),
  ({ property }) => property,
);

const usages = new Set<string>();
for (const file of [...cssFiles, ...codeFiles]) {
  const source = fs.readFileSync(fromRoot(file), 'utf8');
  for (const [, property = ''] of source.matchAll(/var\(\s*(--[\w-]+)/g)) usages.add(property);
}

const unused = [...definitions].filter(([property]) => !usages.has(property)).sort(([left], [right]) => left.localeCompare(right));

finish(
  unused.map(([property, found]) => `${property} (${found.map(({ location }) => location).join(', ')})`),
  `${definitions.size} CSS custom properties, all referenced`,
  { heading: 'Unused CSS custom properties:', fix: 'fix: remove the property from src/styles/, or add the var(...) use that needs it' },
);
