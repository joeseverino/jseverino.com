import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD_OUTPUT_ROOT, getWorkerAssetsDir } from '@cloudflare/build-output-utils';
import {
  type CallExpression,
  type ExportAllDeclaration,
  type ExportNamedDeclaration,
  type Expression,
  type ImportDeclaration,
  type ImportExpression,
  parseSync,
  Visitor,
} from 'oxc-parser';
import { miseConfig } from '../../bin/lib/mise.ts';
import { buildOutDir, buildOutputDir, headersTemplate } from '../../src/lib/build-output.ts';
import { DEPLOY_CHECK } from '../../src/lib/site-config.ts';
import { fromRoot } from '../../src/lib/site-root.ts';
import { readYaml } from '../yaml.ts';
import { tempDir, write } from './helpers/fs.ts';

interface Step {
  id?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
}
interface Job {
  name?: string;
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  steps?: Step[];
}
interface Workflow {
  'run-name'?: string;
  on: Record<string, unknown>;
  env?: Record<string, string>;
  jobs: Record<string, Job>;
}

const workflows = fs.readdirSync(fromRoot('.github/workflows')).map((file) => ({ file, workflow: readYaml<Workflow>(`.github/workflows/${file}`) }));
const jobs = workflows.flatMap(({ file, workflow }) => Object.entries(workflow.jobs).map(([id, job]) => ({ id, job, workflow, where: `${file}: job ${id}` })));
const secretJobs = jobs.filter(({ job }) => JSON.stringify(job).includes('secrets.'));

// deploy-verify and `site land` wait on main's commit for the check-run the deploy opens.
test('the deploy check-run the workflow opens is the one main is waited on for', () => {
  const action = readYaml<{ runs: { steps: Step[] } }>('.github/actions/deploy-check/action.yml');
  assert.equal(action.runs.steps.find((step) => step.id === 'open')?.env?.NAME, DEPLOY_CHECK);
});

// The report job runs bin/pr-comment.ts beside a pull-requests: write token, so it checks out the
// default branch's code (no ref), never the pull request's.
test("the PR comment runs from the default branch's checkout", () => {
  const steps = readYaml<Workflow>('.github/workflows/preview.yml').jobs.report?.steps ?? [];
  const checkout = steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  assert.ok(checkout, 'the report job checks out');
  assert.equal(checkout.with?.ref, undefined);
  assert.ok(steps.some((step) => step.run?.includes('bin/pr-comment.ts')));
});

// The deploy:upload task as a workflow step runs it, with cf replaced by one that writes this
// version-upload record. The record's fields are the ones cf's own upload writes.
function upload(record: Record<string, unknown>, env: NodeJS.ProcessEnv = {}): { status: number | null; outputs: string[] } {
  const dir = tempDir('deploy-upload-');
  const output = path.join(dir, 'output');
  write(path.join(dir, 'record'), `${JSON.stringify({ type: 'wrangler-session', version: 1 })}\n${JSON.stringify(record)}\n`);
  write(path.join(dir, 'cf'), `#!/bin/sh\ncat '${dir}/record' >>"$WRANGLER_OUTPUT_FILE_PATH"\n`);
  fs.chmodSync(path.join(dir, 'cf'), 0o755);
  write(output, '');
  const { status } = spawnSync(fromRoot('mise-tasks/deploy/upload'), {
    env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, usage_commit: 'a'.repeat(40), GITHUB_OUTPUT: output, ...env },
  });
  return { status, outputs: fs.readFileSync(output, 'utf8').split('\n').filter(Boolean) };
}

const uploaded = {
  type: 'version-upload',
  version: 1,
  version_id: '00000000-0000-4000-8000-000000000000',
  preview_url: 'https://v.example.com',
  preview_alias_url: 'https://b.example.com',
};

test('deploy:upload writes every output the workflows read from the upload step', () => {
  const { status, outputs } = upload(uploaded);
  assert.equal(status, 0);
  assert.deepEqual(outputs, [`version=${uploaded.version_id}`, 'url=https://v.example.com', 'alias=https://b.example.com']);
  const written = new Set(outputs.map((line) => line.split('=')[0]));
  const read = workflows.flatMap(({ workflow }) => [...JSON.stringify(workflow).matchAll(/steps\.upload\.outputs\.(\w+)/g)].map(([, name]) => name));
  assert.ok(read.length > 0);
  for (const name of read) assert.ok(written.has(name ?? ''), name);
});

// An empty url would send the verifier to production in place of the version.
test('deploy:upload fails when cf records no version or no preview URL, and a dry run records none', () => {
  assert.notEqual(upload({ ...uploaded, preview_url: undefined }).status, 0);
  assert.notEqual(upload({ type: 'version-deploy' }).status, 0);
  assert.deepEqual(upload({ type: 'version-deploy' }, { usage_dry_run: 'true' }), { status: 0, outputs: [] });
});

// A workflow_run job's own check-run lands on the default branch's commit, which is often the
// deployed one, so a job sharing the name would satisfy the wait before anything deployed.
test('no workflow job is named like the deploy check', () => {
  for (const { id, job, where } of jobs) assert.notEqual(job.name ?? id, DEPLOY_CHECK, where);
});

// Every run of a workflow ci starts is otherwise titled by the workflow's name alone.
test('a workflow ci starts is titled by the ci run it ships', () => {
  const followers = workflows.filter(({ workflow }) => 'workflow_run' in workflow.on);
  assert.ok(followers.length > 0);
  for (const { file, workflow } of followers) assert.match(workflow['run-name'] ?? '', /github\.event\.workflow_run\.display_title/, file);
});

// A package's install script would run beside the secret; package.json's allowScripts is no
// defense once a dependency is compromised.
test('a job that holds a secret runs no package install script', () => {
  for (const { job, workflow, where } of secretJobs) {
    assert.equal(job.env?.npm_config_ignore_scripts ?? workflow.env?.npm_config_ignore_scripts, 'true', where);
  }
});

// The Cloudflare token never shares a job with a token that can sign an attestation or write
// the repository, so a compromised deploy step can neither forge provenance nor rewrite dist.
test('no job holds both a secret and a write to the repository or an attestation', () => {
  for (const { job, where } of secretJobs) {
    for (const scope of ['contents', 'id-token', 'attestations']) assert.notEqual(job.permissions?.[scope], 'write', `${where} holds ${scope}: write`);
  }
});

// A job that sets up with install: 'false' has no node_modules, so every script it runs, through
// `node <file>` or a mise task, imports only node: builtins and files of its own, all the way down.
test('a job that installs no packages runs no script that imports one', () => {
  const taskScripts = (task: string): string[] => {
    const info: { run: unknown[]; file: string | null } = JSON.parse(
      execFileSync('mise', ['tasks', 'info', task, '--json'], { cwd: fromRoot(), encoding: 'utf8' }),
    );
    return [...info.run.filter((line) => typeof line === 'string').flatMap(nodeScripts), ...(info.file ? [info.file] : [])];
  };
  const nodeScripts = (run: string): string[] => [...run.matchAll(/\bnode\s+([^\s'"]+)/g)].map((match) => fromRoot(match[1] ?? ''));
  const scripts = (run: string): string[] => [
    ...nodeScripts(run),
    ...[...run.matchAll(/\bmise\s+run\s+(?:-\S+\s+)*([^\s-]\S*)/g)].flatMap((match) => taskScripts(match[1] ?? '')),
  ];
  const packageFree = jobs
    .filter(({ job }) => job.steps?.some((step) => step.with?.install === 'false'))
    .flatMap(({ job, where }) => (job.steps ?? []).flatMap((step) => (step.run ? scripts(step.run) : [])).map((script) => ({ job: where, script })));
  assert.ok(
    packageFree.some(({ script }) => script.endsWith('bin/publish-dist.ts')),
    'the dist job is among those read',
  );
  const imports = packageFree.flatMap(({ job, script }) =>
    packageImports(script).map((found) => `${job} runs ${path.relative(fromRoot(), script)}, where ${found}`),
  );
  assert.deepEqual(imports, []);
});

// Every specifier the module graph from `entry` loads that is neither a node: builtin nor a relative file,
// as `<importer>: <specifier>`. Type-only imports are erased before Node loads the file.
function packageImports(entry: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file) || !/\.[cm]?[jt]s$/.test(file)) return;
    seen.add(file);
    const load = (source: Expression | null | undefined): void => {
      if (source?.type !== 'Literal' || typeof source.value !== 'string')
        return void found.push(`${path.relative(fromRoot(), file)}: an import no parser can follow`);
      if (source.value.startsWith('.')) walk(path.resolve(path.dirname(file), source.value));
      else if (!source.value.startsWith('node:')) found.push(`${path.relative(fromRoot(), file)}: ${source.value}`);
    };
    const visitor = {
      ImportDeclaration: (node: ImportDeclaration) => node.importKind === 'type' || load(node.source),
      ExportNamedDeclaration: (node: ExportNamedDeclaration) => node.exportKind === 'type' || !node.source || load(node.source),
      ExportAllDeclaration: (node: ExportAllDeclaration) => node.exportKind === 'type' || load(node.source),
      ImportExpression: (node: ImportExpression) => load(node.source),
      // createRequire(...)(specifier) loads a CommonJS module the import graph does not show.
      CallExpression: ({ callee, arguments: [specifier] }: CallExpression) =>
        callee.type === 'CallExpression' && callee.callee.type === 'Identifier' && callee.callee.name === 'createRequire' && load(specifier as Expression),
    };
    new Visitor(visitor).visit(parseSync(file, fs.readFileSync(file, 'utf8')).program);
  };
  walk(entry);
  return found;
}

// The package-free jobs import src/lib/build-output.ts, so it names Cloudflare's paths itself.
test("src/lib/build-output.ts names the paths Cloudflare's build output utilities define", () => {
  assert.equal(buildOutputDir, BUILD_OUTPUT_ROOT);
  assert.equal(buildOutDir, path.relative('/', getWorkerAssetsDir('/')));
});

// A workflow or a gate command line cannot import src/lib/build-output.ts, so each path it writes
// out is held to the one that file derives from Cloudflare's Build Output layout.
test('the workflows and the gates name the build where src/lib/build-output.ts puts it', () => {
  const steps = (file: string) => Object.values(readYaml<Workflow>(`.github/workflows/${file}`).jobs).flatMap((job) => job.steps ?? []);
  const artifact = (file: string, action: string) =>
    steps(file)
      .filter((step) => step.uses?.startsWith(`actions/${action}-artifact@`) && step.with?.name === 'site')
      .map((step) => step.with?.path);
  assert.deepEqual(artifact('ci.yml', 'upload'), [`${buildOutputDir}/`]);
  assert.deepEqual([...artifact('deploy.yml', 'download'), ...artifact('preview.yml', 'download')], [buildOutputDir, buildOutputDir, buildOutputDir]);
  assert.equal(readYaml<Workflow>('.github/workflows/deploy.yml').jobs.attest?.env?.ASSETS, buildOutDir);
  assert.ok(steps('preview.yml').some((step) => step.run === `cp ${headersTemplate} public/_headers`));
  assert.equal(miseConfig('vars.assets_dir'), buildOutDir);
});
