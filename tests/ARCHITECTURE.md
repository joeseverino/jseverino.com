# Test architecture

The map of what verifies the site: the layers, the gates that run them, and the
rules they share. [`tests/README.md`](./README.md) is
the tour, and [Development](../docs/Development.md#gates) owns the gate model
and the CI jobs. Each gate's one-line assertion is its task's `description`,
which `mise tasks --hidden` lists.

## The layers

| Layer | Runs against | Gates |
| :--- | :--- | :--- |
| [`tests/audits/`](./audits/) | the source tree, or the build in `.cloudflare/output/` | `checks:*` before the build, `built:*` on it |
| [`tests/unit/`](./unit/) | the code itself, with no build or browser | `checks:unit` |
| [`tests/playwright/`](./playwright/) | the build served by `astro preview`, in a browser | `browser:e2e`, and `browser:visual` for the fixture build |
| [`tests/edge/`](./edge/) | the build served through the local Workers runtime, by request | `browser:edge` |
| [`bin/deploy-verify.ts`](../bin/deploy-verify.ts) | a live deployment | `deploy:verify` |

Beside these, Biome and the plugins in `tests/*.grit` hold source rules in
`checks:lint`, and the gates that run a tool (types, duplication, knip, Vale,
lychee, zizmor) say what they assert in their descriptions.

## Design rules

- **The build under test.** The browser and edge suites serve the build through
  `astro preview`, which runs it in Cloudflare's `workerd` through the adapter,
  never the dev server. Each of their tasks builds it first through `depends`
  on `mise run build:browser`, so a suite always serves its own tree's build.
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
- **Elements as a person finds them.** A spec finds an element by role, label or
  text. A class stays only where the test measures that component's own style
  or shoots it alone. A lookup for an element that ships hidden passes
  `includeHidden`, so a hidden assertion still names a real element.
- **Readiness is a condition.** A spec waits on `settle()` (fonts and eager
  images), `expect.poll`, or the page's own events, never a sleep or
  `networkidle`.
- **Content by capability.** The functional specs resolve writeups from the
  synced snapshot by what they hold ([`helpers/writeups.ts`](./playwright/helpers/writeups.ts)),
  so renaming a writeup breaks no gate. The visual suite builds only the
  synthetic tree in [`fixtures/content/`](./fixtures/content/), with no network
  call, so a baseline moves only with a layout or a fixture. Baselines are
  macOS Chromium renders.
- **Turnstile stays out.** A spec that does not test the challenge aborts its
  script (`withoutTurnstile`), since its always-pass key solves on its own
  schedule. The contact spec writes the token field the widget writes.
- **An audit is importable.** Each audit exports its rule and runs only under
  `import.meta.main`, so a unit spec tests the rule without a repo or a build.
  It ends through `finish()` in [`lib.ts`](./audits/lib.ts), which requires a
  fix: one for a single rule's problems, or one on each problem.
- **D1 writes meet the schema.** A unit spec that runs a D1 writer builds
  `cloudflare/d1.sql` in `node:sqlite` ([`d1-sqlite.ts`](./unit/helpers/d1-sqlite.ts)),
  so SQLite rejects a column the schema lacks.

### Rules a tool holds

- Biome (`checks:lint`) refuses an explicit `any`, `@ts-ignore`, a non-null
  assertion, a hex color in a stylesheet, and `@playwright/test` imported past
  the harness.
- The plugins [`literal-colors.grit`](./literal-colors.grit) and
  [`literal-font-sizes.grit`](./literal-font-sizes.grit) refuse literal colors
  and font sizes in `src/styles/`, outside the token blocks `mise run sync:tokens`
  fences with `biome-ignore-start`.
- [`client-html-sinks.grit`](./client-html-sinks.grit),
  [`view-transition-hooks.grit`](./view-transition-hooks.grit) and
  [`type-escapes.grit`](./type-escapes.grit) refuse HTML sinks, after-swap
  listeners and type escapes under `src/`, and
  [`vacuous-assertions.grit`](./vacuous-assertions.grit) an inequality that
  passes for any result under `tests/`.
- arbitre and zizmor hold the workflows: a timeout on every job, no
  `-latest` runner, every action pinned to a SHA.

## Adding a new audit

1. Write `tests/audits/check-<thing>.ts`. Resolve paths from `siteRoot` in
   [`src/lib/site-root.ts`](../src/lib/site-root.ts), read built pages through
   `builtPages()`, and end through `finish()`.
2. Declare the task in [`mise-tasks/checks.toml`](../mise-tasks/checks.toml) as
   `checks:<thing>` or [`mise-tasks/built.toml`](../mise-tasks/built.toml) as
   `built:<thing>`, hidden, with a `description` stating what a pass
   guarantees. The aggregates run it by glob.
3. Add its row to the table above, and run `mise run fast`.

## Audit detail

### `check-page-weight.ts`

Four budgets over the emitted output: per-page HTML, CSS (the largest
stylesheet a page inlines, plus any external `.css` a page loads, which leaves
out `embed/bundle.css`), total JS, and each image. Each sits about a quarter
above what the build ships, and raising one is its own commit to the file. It is
the deterministic complement to the weekly Lighthouse run.

## Edge runtime and post-deploy verification

### The edge runtime suite (`tests/edge/`)

The API routes and the served [`public/_headers`](../public/_headers) exist only
in the Workers runtime, so the browser suite cannot see them. The edge suite
uses Playwright's request fixture alone, on the port and runtime
[`playwright.edge.config.ts`](./playwright.edge.config.ts) sets, and its
expectations are the functions in
[`src/lib/edge-expectations.ts`](../src/lib/edge-expectations.ts), which
`deploy:verify` asserts against production.

### Post-deploy verification

`mise run deploy:verify` runs from a clean `main` checkout after a merge
deploys: remote CI status, live headers and HSTS, hash coverage of inline code,
cache rules, every sitemap route, the contact gate, `security.txt` parity, the
`dist` branch and open CodeQL alerts. The `deploy` workflow runs it with
`--origin` against each Worker version's preview URL before production takes
that version; [`bin/deploy-verify.ts`](../bin/deploy-verify.ts) lists its flags.
