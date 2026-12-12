// Turns a finished build into a branch preview: the sitedrift review viewer over every page, then
// the CSP filled again so it covers the viewer. sitedrift wraps only a Workers CI build of a branch
// other than main, so the deploy job sets WORKERS_CI=1 on this step alone and the build itself
// never wraps.

import path from 'node:path';
import { readBuildOutput } from '@cloudflare/build-output-utils';
import { installCloudflarePreview } from 'sitedrift';
import { buildOutDir, buildOutputDir, headersTemplate } from '../src/lib/build-output.ts';
import { CSP_INLINE_MARKER } from '../src/lib/csp.ts';
import { DEFAULT_BRANCH, SITE, SITE_ORIGIN } from '../src/lib/site-config.ts';
import { siteRoot } from '../src/lib/site-root.ts';
import { buildCsp } from './build-csp.ts';
import { cli } from './lib/args.ts';

// What is wrong with the Build Output for the upload. `cf` reads the tree a pull request's build
// wrote, beside the Cloudflare token: readBuildOutput, the reader `cf` itself uses, refuses a field
// it does not know, a symlink and a malformed tree; `cf` refuses a module path outside the
// bundle before reading it; and this refuses another Worker, a second Worker, and a Container,
// whose upload runs Docker on the runner.
export async function buildOutputProblems(root: string): Promise<string[]> {
  const { workers, containers } = await readBuildOutput(root);
  return [
    ...Object.keys(workers)
      .filter((name) => name !== 'default')
      .map((name) => `it carries a second Worker, ${name}`),
    ...(workers.default.config.name === SITE.worker ? [] : [`it names the Worker ${JSON.stringify(workers.default.config.name)}, not "${SITE.worker}"`]),
    ...(containers.length === 0 ? [] : ['it carries a Container']),
  ];
}

export type WrapResult =
  | { installed: true; files: number; branch: string; scriptHashes: string[]; styleHashes: string[] }
  | { installed: false; reason: string };

// The deploy's wrap of the build under root: refuses a build it should not upload, then
// wraps when env names a Workers CI preview branch and fills the CSP again.
export async function wrapPreview(root: string, env: NodeJS.ProcessEnv): Promise<WrapResult> {
  const problems = await buildOutputProblems(root);
  if (problems.length > 0) throw new Error(`${buildOutputDir} is not this site's build: ${problems.join('; ')}`);

  const dir = path.join(root, buildOutDir);
  const wrap = installCloudflarePreview({
    dir,
    live: SITE_ORIGIN,
    brand: SITE.owner,
    productionBranch: DEFAULT_BRANCH,
    // Every inline tag the viewer writes carries the marker build-csp hashes.
    nonce: CSP_INLINE_MARKER,
    env,
  });
  if (!wrap.installed) return { installed: false, reason: wrap.reason };
  const { scriptHashes, styleHashes } = await buildCsp(dir, path.join(root, headersTemplate));
  return { installed: true, files: wrap.files, branch: wrap.branch, scriptHashes, styleHashes };
}

if (import.meta.main) {
  cli({ usage: 'usage: WORKERS_CI=1 WORKERS_CI_BRANCH=<branch> node bin/wrap-preview.ts' });
  const result = await wrapPreview(siteRoot, process.env);
  if (!result.installed) {
    console.error(`wrap-preview: nothing wrapped (${result.reason})\nfix: set WORKERS_CI=1 and WORKERS_CI_BRANCH to a branch other than ${DEFAULT_BRANCH}`);
    process.exit(1);
  }
  console.log(
    `wrap-preview: ${result.files} pages wrapped for ${result.branch}; the CSP covers ${result.scriptHashes.length} inline script and ${result.styleHashes.length} inline style hash(es)`,
  );
}
