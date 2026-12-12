import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BUILD_OUTPUT_ROOT, getWorkerAssetsDir } from '@cloudflare/build-output-utils';
import { load } from 'js-yaml';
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
import { buildOutDir, buildOutputDir, headersTemplate } from '../../src/lib/build-output.ts';
import { DEPLOY_CHECK } from '../../src/lib/site-config.ts';
import { fromRoot } from '../../src/lib/site-root.ts';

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

const yaml = <T>(file: string): T => load(fs.readFileSync(fromRoot(file), 'utf8')) as T;
const workflows = fs.readdirSync(fromRoot('.github/workflows')).map((file) => ({ file, workflow: yaml<Workflow>(`.github/workflows/${file}`) }));

// deploy-verify and `site land` wait on main's commit for the check-run the deploy opens.
test('the deploy check-run the workflow opens is the one main is waited on for', () => {
  const action = yaml<{ runs: { steps: Step[] } }>('.github/actions/deploy-check/action.yml');
  assert.equal(action.runs.steps.find((step) => step.id === 'open')?.env?.NAME, DEPLOY_CHECK);
});

// The report job runs bin/pr-comment.ts beside a pull-requests: write token, so it checks out the
// default branch's code (no ref), never the pull request's.
test("the PR comment runs from the default branch's checkout", () => {
  const steps = yaml<Workflow>('.github/workflows/preview.yml').jobs.report?.steps ?? [];
  const checkout = steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  assert.ok(checkout, 'the report job checks out');
  assert.equal(checkout.with?.ref, undefined);
  assert.ok(steps.some((step) => step.run?.includes('bin/pr-comment.ts')));
});

// A workflow_run job's own check-run lands on the default branch's commit, which is often the
// deployed one, so a job sharing the name would satisfy the wait before anything deployed.
test('no workflow job is named like the deploy check', () => {
  for (const { file, workflow } of workflows) {
    for (const [id, job] of Object.entries(workflow.jobs)) assert.notEqual(job.name ?? id, DEPLOY_CHECK, `${file}: job ${id}`);
  }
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
  for (const { file, workflow } of workflows) {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (!JSON.stringify(job).includes('secrets.')) continue;
      assert.equal(job.env?.npm_config_ignore_scripts ?? workflow.env?.npm_config_ignore_scripts, 'true', `${file}: job ${id}`);
    }
  }
});

// The Cloudflare token never shares a job with a token that can sign an attestation or write
// the repository, so a compromised deploy step can neither forge provenance nor rewrite dist.
test('no job holds both a secret and a write to the repository or an attestation', () => {
  const writes = ['contents', 'id-token', 'attestations'];
  for (const { file, workflow } of workflows) {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (!JSON.stringify(job).includes('secrets.')) continue;
      for (const scope of writes) assert.notEqual(job.permissions?.[scope], 'write', `${file}: job ${id} holds ${scope}: write`);
    }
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
  const packageFree = workflows.flatMap(({ file, workflow }) =>
    Object.entries(workflow.jobs)
      .filter(([, job]) => job.steps?.some((step) => step.with?.install === 'false'))
      .flatMap(([id, job]) =>
        (job.steps ?? []).flatMap((step) => (step.run ? scripts(step.run) : [])).map((script) => ({ job: `${file}: job ${id}`, script })),
      ),
  );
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
  const steps = (file: string) => Object.values(yaml<Workflow>(`.github/workflows/${file}`).jobs).flatMap((job) => job.steps ?? []);
  const artifact = (file: string, action: string) =>
    steps(file)
      .filter((step) => step.uses?.startsWith(`actions/${action}-artifact@`) && step.with?.name === 'site')
      .map((step) => step.with?.path);
  assert.deepEqual(artifact('ci.yml', 'upload'), [`${buildOutputDir}/`]);
  assert.deepEqual([...artifact('deploy.yml', 'download'), ...artifact('preview.yml', 'download')], [buildOutputDir, buildOutputDir, buildOutputDir]);
  assert.equal(yaml<Workflow>('.github/workflows/deploy.yml').jobs.attest?.env?.ASSETS, buildOutDir);
  assert.ok(steps('preview.yml').some((step) => step.run === `cp ${headersTemplate} public/_headers`));
  const assetsDir = execFileSync('mise', ['config', 'get', '-f', fromRoot('mise.toml'), 'vars.assets_dir'], { encoding: 'utf8' }).trim();
  assert.equal(assetsDir, buildOutDir);
});
