import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { miseConfig } from '../../bin/lib/mise.ts';
import { readYaml } from '../yaml.ts';

// GitHub's path filter cannot read mise.toml, so the list is written out and held to vars.docs here.
test('a pull request that edits any doc the docs gates read runs the link check', () => {
  const docs = miseConfig('vars.docs')
    .split(/\s+/)
    // A pathspec's magic prefix, such as :(glob), says how git matches; the path follows it.
    .map((spec) => spec.replaceAll("'", '').replace(/^:\([^)]*\)/, ''));
  const workflow = readYaml<{ on: { pull_request: { paths: string[] } } }>('.github/workflows/link-check.yml');
  const paths = workflow.on.pull_request.paths;
  for (const spec of docs) {
    const sample = spec.replaceAll('*', 'sample');
    assert.ok(
      paths.some((glob) => path.matchesGlob(sample, glob)),
      `${spec} is in vars.docs but not in link-check.yml's paths`,
    );
  }
});
