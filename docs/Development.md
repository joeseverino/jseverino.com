# Development

How the repository is built, checked, and shipped. Every script is in
[Commands](./Commands.md); the test suites are toured in
[`tests/README.md`](../tests/README.md).

## Setup

[mise](https://mise.jdx.dev) installs the toolchain. Node is pinned in [`mise.toml`](../mise.toml) with its checksums in [`mise.lock`](../mise.lock). npm is pinned there too, in place of the one Node bundles. `mise install` installs the tools every task needs. A tool only one gate or task runs is marked lazy there, and its first run installs it from `mise.lock`.

The npm packages come from mise's `[deps.npm]` provider. Before any `mise run` or `mise exec`, it runs `npm ci` from the lockfile in two cases:

- `package.json` or `package-lock.json` changed since the last install.
- `node_modules` is missing.

So a fresh checkout, or a pull that moves the lockfile, installs on the first task it runs. `mise deps install npm` runs it on its own. `--no-deps` skips it for one run. CI installs packages per job in its setup action instead.

Machine paths for the content sync go in the `[env]` of a gitignored `mise.local.toml` ([Vault Workflow](./Vault-Workflow.md#local-workflow)). So do the dev server's settings, which `astro.config.ts` reads from the environment mise exports:

```toml
[env]
DEV_ALLOWED_HOSTS = "laptop.example.com"  # comma-separated hostnames the dev server answers to
DEV_HOST = "true"                         # bind all interfaces
DEV_PORT = "4322"                         # pin the port
```

The contact form needs Cloudflare Turnstile keys. For local work, put
Turnstile's always-passing test keys in a gitignored `.env`:

```sh
PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
```

Astro reads the site key at build time, and the local Worker runtime
(`mise run dev`, `mise run preview`) reads the secret. With a test secret,
[`turnstile.ts`](../src/lib/api/turnstile.ts) also accepts siteverify's test
hostname (`localhost`) and action (`test`); any other secret requires
`jseverino.com` and the contact action. Production keeps the site key as a
repository variable and the secret as a Worker secret
([Cloudflare](./Cloudflare.md#worker-configuration)). Then:

```sh
mise install
mise doctor project                     # is this checkout ready to work in
mise run dev                            # Astro dev server
mise run build && mise run preview      # the build on the Workers runtime
mise run dev:look /resume/              # screenshots at 390, 768 and 1440, light and dark, before a layout change is done
```

`mise doctor project` runs the readiness checks `mise.toml` declares under
`[doctor.checks]`: the npm packages match the lockfile, `gh` is signed in,
the cache root exists, and Playwright's browsers are installed. Each failure
prints its fix. It never runs on
its own and is no gate: CI has no `gh` login, and the checks describe this
machine, not the change.

Every checkout and worktree shares one cache root, `SITE_CACHE_DIR` in
`mise.toml`'s `[env]`, whose comment says what it holds.

## Code

Everything is TypeScript, run directly by Node 26, which strips the types: no
build step and no loader. Syntax Node cannot strip (enums, namespaces, parameter
properties) is out, so `erasableSyntaxOnly` is on and every relative import
names its `.ts` file. `mise run checks:types` is the one strict
check over the repo, `.astro` files included: `tsc` reads them through
`@astrojs/ts-content-mapper`. Shared logic lives
once, in `bin/lib/`, `src/lib/`, or a test helper, and the
gate fails on duplicated code.

Biome, pinned in `mise.toml`, is the one formatter and linter. It formats the TypeScript, JSON, CSS and YAML and lints them from its recommended rules. `biome.jsonc` names what it leaves out and why.

Biome also enforces these:

- An `.astro` file's frontmatter and scripts carry no explicit `any` and no `@ts-ignore`.
- A stylesheet carries no literal color: `noHexColors` covers hex, and the plugin `tests/literal-colors.grit` covers the named and `rgb()`/`hsl()` spellings.
- A stylesheet carries no rem, px or em `font-size`, through the plugin `tests/literal-font-sizes.grit`.
- A script under `src/` assigns no `innerHTML` or `outerHTML` and calls no `insertAdjacentHTML`, through the plugin `tests/client-html-sinks.grit`, and listens for no `astro:after-swap`, through `tests/view-transition-hooks.grit`.
- Code under `src/` casts through neither `never` nor `unknown` (`as never`, `as unknown as`), through the plugin `tests/type-escapes.grit`.
- A test asserts the expected value: an inequality against an empty list or an object made in the call passes for any result, and the plugin `tests/vacuous-assertions.grit` refuses it under `tests/`.
- No function passes Biome's default cognitive-complexity bound (`noExcessiveCognitiveComplexity`, 15), `.astro` frontmatter and scripts included.

`mise run checks:lint` fails on any difference or any finding at warning or above, and `mise run fix:lint` applies the fixes Biome can make.

Vale, pinned in `mise.toml`, holds the engineering docs to the repository's wording rules: no em dash, no praise or filler word, no "not X, but Y" contrast, no narration of how the code came to be, sentence-case headings, and no gate named other than by its task. `tests/vale/vale.ini` and the rules beside it in `tests/vale/styles/Site/` say what each refuses, and `mise run checks:prose` runs them.

## Gates

Every gate is a hidden mise task named `<job>:<gate>`, declared in its job's
file under [`mise-tasks/`](../mise-tasks/); `mise tasks --hidden` lists each
with what it asserts, and CI runs the same tasks. Four aggregates run them:

- `mise run fast` runs every static `checks:*` gate, collecting every failure.
- `mise run check` runs them, then the production build, then the `built:*`
  gates on what it built, exactly as CI's `build` job does.
- `mise run browser` builds once with the test site key and runs the three
  `browser:*` suites one at a time.
- `mise run ci` is `check`, then `browser`.

The builds, the browser suites and `dev:look` take the machine's heavy turn:
mise's task locks `gate` and `heavy`, which every checkout, worktree and
project on the machine can name, so two of them never run at once and never
contend for memory or a suite's fixed port. A task waits for its turn, and
its timeout starts once it holds it.

mise runs the gates of a phase side by side, prints each one's output whole
under its name, enforces each task's timeout, and ends on the gates that
failed; a failing gate prints its own fix. The gates read the committed
checkout and never the vault, so new editorial content is synced
(`mise run sync:content`) before it is checked. `mise run diff:build` builds
HEAD and the working tree and reports any change to the shipped output.
The deploy and preview workflows run their `cf` commands as the
`deploy:upload`, `deploy:promote` and `deploy:triggers` tasks, and
`built:deploy` runs each as a dry run on the build, which needs no
credentials, so a pull request runs its own deploy commands before it merges.
After a merge, `mise run deploy:verify` waits for the commit's required
checks and then verifies the live site.

```mermaid
flowchart TB
    A["Source change"] --> B["mise run fast (checks:*)"] --> C["mise run check (checks:*, the build, built:*)"] --> D["Push the branch, open a PR"]
    G["mise run browser (browser:*)"] -.-> C
    D --> CI
    CI -- "site artifact" --> P["preview: a version, wrapped and verified"]
    P --> M["Merge: site land"]
    M --> MCI["ci on main's tip"] --> V["deploy: deploy:upload, verify the version at its preview URL"]
    V --> L["deploy:promote, deploy:triggers, attest, dist"] --> F["mise run deploy:verify"]

    subgraph CI ["ci on the PR, independent jobs"]
        direction LR
        CB["build"] ~~~ CE["e2e"] ~~~ CV["visual"] ~~~ CG["edge"]
    end
```

## Test policy

New functionality ships with automated coverage in the same change, and a fix
for a reproducible defect ships with a regression test, at the layer that
matches what changed:

| Change | Layer |
| :--- | :--- |
| Pure library logic | [`tests/unit/`](../tests/unit/) |
| An invariant about the source tree | [`tests/audits/`](../tests/audits/) |
| Rendered or interactive behavior | [`tests/playwright/`](../tests/playwright/) |
| Headers, CSP, or the API routes as the Workers runtime serves them | [`tests/edge/`](../tests/edge/) |

A new audit is a hidden task in its job's file under `mise-tasks/`;
[`tests/ARCHITECTURE.md`](../tests/ARCHITECTURE.md#adding-a-new-audit) has the
steps.

## Continuous integration

| Workflow | Trigger | Does | Verified result |
| --- | --- | --- | --- |
| [`ci`](../.github/workflows/ci.yml) | push and pull request to `main` | `build` runs `mise run check` and uploads the build as the `site` artifact; `e2e` runs in Playwright's image and the `playwright` matrix runs `visual` and `edge`, one `browser:*` task per job. No job waits on another; the workflow's comments say what each job does. | Green checks on the committed tree; a summary on every job, with each gate or browser project and its result. |
| [`preview`](../.github/workflows/preview.yml) | `ci` completed on a pull request | Ships `ci`'s `site` artifact as an Access-protected preview version verified at its preview URL, and keeps one comment on the pull request current with `ci`'s summaries and the preview's, whatever `ci` concluded. Each run is titled with the branch and the pull request. | A `deploy` check on the pull request's commit naming the version URL. |
| [`deploy`](../.github/workflows/deploy.yml) | `ci` completed on `main` | Ships `main`'s tip: the `site` artifact as a version verified at its preview URL before it takes all traffic, then attested and committed to the [`dist` branch](./Dist-Branch.md). A superseded commit's check passes at once. Each run is titled with the commit it ships; the workflow's comments say what each job does. | A `deploy` check on every shipped commit; the `release-<sha>` artifact for each production deploy. |
| [`dependency review`](../.github/workflows/dependency-review.yml) | pull request | Audits manifest package updates for high-severity advisories, passing at once when no manifest changed; comments only when it blocks. | Pull request status validation. |
| [`release`](../.github/workflows/release.yml) | `v*` tag | Publishes the tagged commit's production deploy: the `release-<sha>` artifact the `deploy` workflow attested (the archive production served, its CycloneDX SBOM, and both Sigstore bundles). Nothing is rebuilt, so a tag on a commit `main` never deployed fails. The tag is signed by convention; the trigger does not verify it. | A GitHub release whose files verify with `gh attestation verify`. |
| [`scorecard`](../.github/workflows/scorecard.yml) | weekly, branch-protection change | OpenSSF Scorecard supply-chain posture, published to the OpenSSF API (the README's badge) and uploaded as SARIF to code scanning. | The published score, and a code scanning alert per check with findings. |
| [`link check`](../.github/workflows/link-check.yml) | docs or `mise.toml` changes, weekly | `mise run links:docs` and `mise run links:content` check every external link online with the pinned lychee (self-domain links excluded; 403/429/999 accepted as answered). | Each check's Markdown report in the job summary, its failures in the log. |
| [`lighthouse`](../.github/workflows/lighthouse.yml) | weekly | `mise run lighthouse` runs the lockfile's Lighthouse (the same generation PageSpeed Insights scores with) against the live URLs in `tests/lighthouse.json`. | Fails on any score below its floor in `tests/lighthouse.json`. Scores in the job summary, reports as artifacts. |
| [`security.txt expires`](../.github/workflows/security-txt-expires.yml) | monthly | Runs `mise run checks:security-txt`, which fails from 60 days before `security.txt` expires. | A failed scheduled run, which GitHub emails. |

CodeQL runs as GitHub's default setup on pushes, pull requests and a weekly
schedule, declared in [`.github/repo.json`](../.github/repo.json) with the
`main` ruleset's code scanning rule, which holds a merge on a high-severity
alert ([GitHub Settings](./GitHub-Settings.md)).

Workflow hardening (pinned actions, job-scoped permissions, credential-free
checkouts) is in [Security](./Security.md#supply-chain-and-ci).

## Documentation

Docs change in the same commit as the code they describe. `mise run checks:doc-links`
(lychee, offline) fails when a relative link, anchor, or image points at
nothing, and `mise run checks:docs` when a `mise run` reference or a
backticked repo path does, or a doc runs an npm script. Both read only tracked files. The task list in
`docs/Commands.md` is generated:
`mise generate task-docs --inject --output docs/Commands.md`.
