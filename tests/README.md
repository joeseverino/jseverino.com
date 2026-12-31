# Tests and validation

Every change passes the layers below. Each check is a mise task, a gate,
declared in its job's file under [`mise-tasks/`](../mise-tasks/):
`mise tasks --hidden` lists every gate with what it asserts, and
[Development](../docs/Development.md#gates) has the model that runs them locally,
in CI and after a deploy.

```sh
mise run fast                                # the static gates, collect-all
mise run check                               # + the build and every gate on it
mise run ci                                  # + the browser suites

mise run checks:unit tests/unit/json.test.ts # one unit spec, under the pinned Node
mise run checks:lint bin/dev-look.ts         # lint only the files a change touches
mise run browser:edge                        # the edge runtime suite
mise run browser:e2e smoke.spec.ts --ui      # one functional spec, in Playwright's runner
mise run browser:visual --update-snapshots   # re-baseline after an intentional design change
mise run dev:look all                        # see every page at each width and scheme
```

## The layers

| Layer | Holds | Runs against | Gates |
| :--- | :--- | :--- | :--- |
| [`audits/`](./audits/) | an invariant over every file, or over the build | the source tree, or the build in `.cloudflare/output/` | `checks:*` before the build, `built:*` on it |
| [`unit/`](./unit/) | library logic, and one repository file's rule (a workflow's permissions, `repo.json`) | the code itself, with no build or browser | `checks:unit` |
| [`playwright/`](./playwright/) | rendered and interactive behavior | the build served by `astro preview`, in a browser | `browser:e2e`, and `browser:visual` for the fixture build |
| [`edge/`](./edge/) | headers, the CSP and the API routes | the build in the local Workers runtime, by request | `browser:edge` |
| [`bin/deploy-verify.ts`](../bin/deploy-verify.ts) | what only a deployment shows | a live deployment | `deploy:verify` |

Beside these, `checks:lint` holds source rules through Biome and the plugins in
`tests/*.grit` ([Development](../docs/Development.md#code)).

## Design rules

- **The build under test.** The browser and edge suites serve the build through
  `astro preview`, which runs it in Cloudflare's `workerd` through the adapter,
  never the dev server. Each of their tasks builds it first through `depends`,
  so a suite always serves its own tree's build.
- **Projects by file name.** In [`playwright.config.ts`](./playwright.config.ts),
  `*.mobile.spec.ts` runs on the mobile devices, `*.single.spec.ts` on
  `chromium-desktop` alone, and the rest on every desktop engine. In CI a
  failure runs once more with a trace, and a pass only on that retry fails the run.
- **One harness.** Every browser and edge spec imports `test` and `expect` from
  [`helpers/test.ts`](./playwright/helpers/test.ts), which a `noRestrictedImports`
  override in `biome.jsonc` enforces. On WebKit that module drops
  `upgrade-insecure-requests` from the preview's document CSP, since WebKit
  upgrades the plain-http preview and loads nothing; production keeps the
  directive. Its route turns on WebKit's interception, which fails Turnstile's
  `blob:` load, so the module names that one console error for `smoke.spec.ts`.
- **Pages from the sitemap.** The [routes](./playwright/routes.single.spec.ts) and
  [responsive layout](./playwright/responsive-layout.single.spec.ts) suites read
  every page from the sitemap, so a new writeup is covered with no test to add.
- **Content by capability.** The functional specs resolve writeups from the
  synced snapshot by what they hold ([`helpers/writeups.ts`](./playwright/helpers/writeups.ts)),
  so renaming a writeup breaks no gate. The visual suite builds only the
  synthetic tree in [`fixtures/content/`](./fixtures/content/), with no network
  call, so a baseline moves only with a layout or a fixture, never a publish.
- **D1 writes meet the schema.** A unit spec that runs a D1 writer builds
  `cloudflare/d1.sql` in `node:sqlite` ([`d1-sqlite.ts`](./unit/helpers/d1-sqlite.ts)),
  so SQLite rejects a column the schema lacks.

## Writing a test

- **Name.** A test's name is the behavior it holds, written as a sentence: what
  is true, with no subject prefix and no "should". It never holds a value
  computed when the file loads (a time, a random path): each Playwright worker
  loads the file again, and a name that differs between them fails the run as a
  test not found.
- **Shape.** Each behavior is tested once. A `describe` groups tests only where
  a file holds more than one subject; it never wraps a whole file. Setup two
  files share lives in `unit/helpers/` or `playwright/helpers/`.
- **Elements as a person finds them.** A spec finds an element by role, label or
  text. A class stays only where the test measures that component's own style
  or shoots it alone. A lookup for an element that ships hidden passes
  `includeHidden`, so a hidden assertion still names a real element.
- **Readiness is a condition.** A spec waits on Playwright's own assertions,
  `expect.poll`, or the page's own events, never a sleep or `networkidle`.
- **Turnstile stays out.** A spec that does not test the challenge aborts its
  script (`withoutTurnstile`), since its always-pass key solves on its own
  schedule. The contact spec writes the token field the widget writes.

## Adding an audit

1. Write `tests/audits/check-<thing>.ts`. Resolve paths from `siteRoot` in
   [`src/lib/site-root.ts`](../src/lib/site-root.ts) and read built pages through
   `builtPages()`. Export the rule and run it only under `import.meta.main`, so
   a unit spec tests it without a repo or a build. End through `finish()` in
   [`lib.ts`](./audits/lib.ts), which requires a fix: one for a single rule's
   problems, or one on each problem.
2. Declare the task in [`mise-tasks/checks.toml`](../mise-tasks/checks.toml) as
   `checks:<thing>` or [`mise-tasks/built.toml`](../mise-tasks/built.toml) as
   `built:<thing>`, hidden, with a `description` stating what a pass
   guarantees. The aggregates run it by glob.

## The edge suite

The API routes and the served [`public/_headers`](../public/_headers) exist only
in the Workers runtime, so the browser suite cannot see them. The edge suite
uses Playwright's request fixture alone, on the port
[`playwright.edge.config.ts`](./playwright.edge.config.ts) sets. Its
expectations are the functions in
[`src/lib/edge-expectations.ts`](../src/lib/edge-expectations.ts), which
`deploy:verify` asserts against a live deployment.

## Post-deploy verification

`mise run deploy:verify` runs from a clean `main` checkout after a merge
deploys. It waits for the commit's required checks and its `deploy` check, then
probes the live site, every check even after an earlier one fails:

- headers, with HSTS, on `/`, `/contact/` and a writeup from the sitemap;
- every sitemap route answers 200 and matches the `dist` branch byte for byte;
- the home page's inline script and stylesheet are covered by the CSP's hashes;
- cache rules on a fingerprinted and a stable asset, and a real 404;
- the contact form carries a Turnstile site key, and a post without a valid
  token is refused;
- the preview proxy is absent, `security.txt` matches the committed file, and
  no CodeQL alert is open.

The `preview` and `deploy` workflows run it with `--origin` against a Worker
version's own preview URL, before that version takes any traffic;
`mise run deploy:verify --help` lists the flags.
