// Reads the content root the build reads (src/content, or SITE_CONTENT_ROOT's tree) straight from
// disk, for code outside Astro's content layer.
import fs from 'node:fs';
import path from 'node:path';
import { contentRoot } from './content-root.ts';
import { type ParsedFrontmatter, parseFrontmatter } from './frontmatter.ts';
import { siteRoot } from './site-root.ts';

export interface SnapshotWriteup extends ParsedFrontmatter {
  slug: string;
  source: string;
}

export const DOCUMENT_FILE = 'index.mdx';

export function snapshotWriteups(): SnapshotWriteup[] {
  const dir = path.resolve(siteRoot, contentRoot, 'writeups');
  return fs
    .globSync(`*/${DOCUMENT_FILE}`, { cwd: dir })
    .map((file) => path.dirname(file))
    .sort()
    .map((slug) => {
      const source = fs.readFileSync(path.join(dir, slug, DOCUMENT_FILE), 'utf8');
      return { slug, source, ...parseFrontmatter(source) };
    });
}
