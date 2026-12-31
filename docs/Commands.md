# Command reference

Every command in the repository is a mise task. `mise run <task>` runs one, and
arguments after the task name go to its script unchanged:
`mise run site validate`, `mise run cloudflare plan --json`, `mise run build --timings`.
`mise run site --help` lists the publishing commands ([Site CLI](./Site-CLI.md)).

The list below is generated from each visible task's `description`. The gates
are hidden tasks: `mise tasks --hidden` lists each with what its pass
guarantees, and [Development](./Development.md#gates) has the model.

## Every task

<!-- mise-tasks -->
## `browser`

- **Usage:** `browser`

Run every browser gate: one build with the test site key, then each suite

## `build`

- **Usage:** `build`

Build what every deploy ships: the writeup index, astro build, then the CSP hashes

## `build:browser`

- **Usage:** `build:browser`

Build what the browser suites serve: the deploy build, with Turnstile's test site key

## `built`

- **Usage:** `built`

Run every gate on the build in .cloudflare/output/, collect-all (CI job build, last phase)

## `check`

- **Usage:** `check`

Check a change: every static gate, the production build, then every gate on what it built (CI job build)

## `checks`

- **Usage:** `checks`
- **Aliases:** `fast`

Run every static gate, collect-all (CI job build, first phase)

## `ci`

- **Usage:** `ci`

Run every gate the pipeline runs: check, then the browser suites

## `clean:generated`

- **Usage:** `clean:generated`

Remove build output (`.cloudflare/output/`, `dist/`), the generated types, `.astro/` and the Vite cache; shared caches, synced content and local D1 data stay

## `cloudflare`

- **Usage:** `cloudflare`

Hold the live zone and account to `cloudflare/zone.json`: `check` diffs them (read token; exit 1 on drift), `plan` lists the API calls an apply would make, `apply --yes` makes them (edit token; owned rules only)

## `d1:schema`

Apply `cloudflare/d1.sql` to the D1 database bound as `DB`: `local` (the one `mise run preview` serves) or `remote` (production)


- **Usage:** `d1:schema <database>`

### Arguments
- **`<database>`** — The local database or production

  **Choices:** `local`, `remote`

## `deploy:promote`

Send all of production's traffic to an uploaded Worker version, annotated with its commit; `--dry-run` prints the request with no credentials


- **Usage:** `deploy:promote <FLAGS>`

### Flags
- **`--version <id>`** — The version `deploy:upload` created
- **`--commit <sha>`** — The commit the version is of
- **`--dry-run`** — Print the request without sending it

## `deploy:triggers`

Apply the build's triggers: versions carry none, so this applies `cloudflare.config.ts`'s workersDev and previewUrls; `--dry-run` checks them with no credentials


- **Usage:** `deploy:triggers [--dry-run]`

### Flags
- **`--dry-run`** — Run cf's checks without applying the triggers

## `deploy:upload`

Upload the build in `.cloudflare/output/` as a Worker version tagged with its commit, under a branch's preview alias when given one; `--dry-run` checks it with no credentials


- **Usage:** `deploy:upload <FLAGS>`

### Flags
- **`--commit <sha>`** — The commit the build is of: the version's message, and its tag in short form
- **`--branch <branch>`** — A pull request's branch, which names the version's preview alias
- **`--dry-run`** — Run cf's checks on the build without uploading

## `deploy:verify`

- **Usage:** `deploy:verify`

Verify remote CI and the live production deploy, after the merge deploys, from a residential IP

## `dev`

- **Usage:** `dev`

Start the local dev server

## `dev:look`

- Depends: build:browser

- **Usage:** `dev:look`

Screenshot pages of the build as `preview` serves it, at each width in light and dark, to see a layout change; exit 1 on a page that scrolls sideways or fails to load

## `diff:build`

- **Usage:** `diff:build`

Build HEAD and the working tree, and show what changed in the shipped site

## `fix:lint`

- **Usage:** `fix:lint`

Apply Biome's safe fixes and formatting to the files biome.jsonc covers, and report what it cannot fix

## `github`

- **Usage:** `github`

Hold the live repository settings, security features, Actions permissions, and `main` ruleset to `.github/repo.json`: `check` diffs them (exit 1 on drift), `plan` lists the API calls an apply would make, `apply --yes` makes them (admin token)

## `lighthouse`

- **Usage:** `lighthouse`

Run Lighthouse against the live site with the URLs and floors in `tests/lighthouse.json` (needs Playwright's Chromium, or `CHROME_PATH`; CI runs it weekly)

## `links:content`

- **Usage:** `links:content`

Check that every external link in the published content answers (online); links to jseverino.com itself are built:links' job

## `links:docs`

- **Usage:** `links:docs`

Check that every external link in the engineering docs answers (online)

## `make:embed`

- **Usage:** `make:embed`

Regenerate `public/embed/bundle.css`, the embeddable stylesheet (brand vars, base.css, inlined Inter)

## `make:font`

Re-subset the Inter webfont to the site's characters, weights and optical-size axis, from the committed file or an upstream Inter release


- **Usage:** `make:font [--source <font>] [--output <font>]`

### Flags
- **`--source <font>`** — Inter variable font to start from (default: the committed font, already a subset, so a wider set needs an upstream release)
- **`--output <font>`** — Where to write the result (default: the committed font)

## `make:icons`

- **Usage:** `make:icons`

Regenerate favicons and brand marks

## `make:og`

- **Usage:** `make:og`

Regenerate the Open Graph card

## `make:social`

- **Usage:** `make:social`

Regenerate the GitHub social preview

## `preview`

- **Usage:** `preview`

Serve the build through the local Worker runtime: _headers, redirects, the 404 page and the API routes, as production serves them

## `preview:wrap`

- **Usage:** `preview:wrap`

Turn the finished build into a branch preview: add the review viewer, then rebuild the CSP to cover it

## `publish:dist`

- **Usage:** `publish:dist`

Commit a build directory to the `dist` branch, as the deploy workflow's `dist` job does; `--push` pushes it

## `setup:browsers`

Install the named Playwright browsers and their system packages


- **Usage:** `setup:browsers <browser>…`

### Arguments
- **`<browser>…`** — A browser to install

  **Choices:** `chromium`, `firefox`, `webkit`

## `sign:security`

- **Usage:** `sign:security`

Re-sign `public/.well-known/security.txt` with the security@ key, after an edit, a new `Expires` or a rotated key

## `site`

- **Usage:** `site`

Run the publishing CLI: `mise run site <command>` (validate, publish, land, featured, manage, …)

## `snapshot:github`

- **Usage:** `snapshot:github`

Refresh the committed GitHub repo snapshot, the only source the portfolio Software list reads for repos

## `snapshot:software`

- **Usage:** `snapshot:software`

Refresh the committed PyPI/npm snapshot (versions, monthly downloads); fails without writing if any lookup fails

## `sync:contact-openapi`

- **Usage:** `sync:contact-openapi`

Regenerate the contact OpenAPI from its request contract

## `sync:content`

- **Usage:** `sync:content`

Pull published content from the vault into `src/content/`, overwriting any edit made there by hand

## `sync:contract`

- **Usage:** `sync:contract`

Regenerate the typed projections of the content contract

## `sync:tokens`

- **Usage:** `sync:tokens`

Pull design and brand tokens from `severino-brand` into the repo
<!-- /mise-tasks -->
