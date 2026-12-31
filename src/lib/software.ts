// The Software tab's entries, built only from committed snapshots (GitHub's repo
// list, npm's versions and downloads) and the curation in
// software.config.ts, so a build calls no outside API.

import registry from '../data/package-registry.json' with { type: 'json' };
import { fixtureContent } from './content-root.ts';
import { getGithubRepos } from './github.ts';
import { joinInline } from './html.ts';
import { FEATURED, PACKAGES, SELF_HOSTED, SKIP, WRITEUPS } from './software.config.ts';

// Empty in a fixture build, and for a package not yet in the snapshot.
type SoftwarePackage = { version?: string; downloadsPerMonth?: number };

export type SoftwareEntry = {
  title: string;
  description: string;
  repoUrl: string;
  language?: string | undefined;
  updatedAt?: string | undefined;
  featured: boolean;
  selfHosted: boolean;
  archived: boolean;
  writeupSlug?: string | undefined;
  package?: SoftwarePackage | undefined;
  order: number;
};

// From the committed snapshot (`mise run snapshot:software`), so a build never calls npm.
const published: Record<string, SoftwarePackage> = fixtureContent ? {} : registry.packages;

export function getSoftware(): SoftwareEntry[] {
  const entries: SoftwareEntry[] = getGithubRepos()
    .filter((repo) => !repo.fork && !SKIP.has(repo.name) && repo.description.trim() !== '')
    .map((repo) => {
      const rank = FEATURED.indexOf(repo.name);
      return {
        title: repo.name,
        description: repo.description,
        repoUrl: repo.url,
        language: repo.language ?? undefined,
        updatedAt: repo.pushedAt || undefined,
        featured: rank >= 0,
        selfHosted: SELF_HOSTED.has(repo.name),
        archived: repo.archived,
        writeupSlug: WRITEUPS[repo.name],
        package: PACKAGES.has(repo.name) ? (published[repo.name] ?? {}) : undefined,
        order: rank >= 0 ? rank : 999,
      };
    });

  // Never by last-pushed: any repo push would reorder the list.
  return entries.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}

// 'YYYY-MM' -> 'Oct 2026'. A malformed snapshot value fails the build.
function formatUpdated(ym?: string): string {
  return ym ? Temporal.PlainYearMonth.from(ym).toPlainDate({ day: 1 }).toLocaleString('en-US', { month: 'short', year: 'numeric' }) : '';
}

export function metaLine(entry: SoftwareEntry): string {
  return joinInline([entry.language, formatUpdated(entry.updatedAt)]);
}
