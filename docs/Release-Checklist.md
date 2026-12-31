# Release checklist

The steps around a release that need a person or a deployed environment; every
other check is a gate CI runs ([Development](./Development.md#gates)).

Use it for every pull request that deploys to production, signed releases,
and any change that affects content sync, generated assets, Cloudflare headers, CSP, CSP reporting, SEO
metadata, D1 schema, or the contact form.

## 1. Preflight

Release work happens on a branch cut from a current `origin/main`; `main`
changes only by a merged pull request:

```sh
git fetch origin
git switch -c <branch> origin/main   # or, on an existing branch: git rebase origin/main
git status -sb
```

The worktree is clean before the gate runs.

## 2. Local release gate

On macOS, `mise run ci` runs every gate the pipeline runs, the visual baselines
included ([Development](./Development.md#gates)). A layout change follows
[the baseline rule](../AGENTS.md#visual-baselines).

If [`public/.well-known/security.txt`](../public/.well-known/security.txt)
changed (edited fields, bumped `Expires`, rotated the WKD key), re-sign before
committing:

```sh
mise run sign:security
mise run checks:security-txt
```

## 3. Pull request and merge

[Development](./Development.md#continuous-integration) has what each workflow
does. The steps left to a person:

1. Push the branch and open a pull request against `main`. Content changes go
   through `site publish` and `site land` ([Site CLI](./Site-CLI.md)).
2. Review the preview version its `deploy` check names, with the review service
   token ([preview access](./Cloudflare.md#preview-access)), by the
   [review procedure](./Deployment-Preview-Review.md#review-procedure).
3. Merge once the required checks pass.
4. Verify production from a clean, current `main`:

   ```sh
   git switch main && git pull --ff-only
   mise run deploy:verify
   ```

   It waits for the deploy, then probes the live site
   ([post-deploy verification](../tests/README.md#post-deploy-verification)).

## 4. Signed version tag

Tag a versioned release once its commit is on `main` and deployed, within 90
days, while the deploy's `release-<sha>` artifact exists. The tag's push
publishes that artifact as an immutable release
([`release.yml`](../.github/workflows/release.yml)), so a tag is never moved and
a fix ships as the next version.

```sh
git tag -s v<version> -m "v<version> - <release summary>"
git tag -v v<version>
git push origin v<version>
```

`<version>` is the `version` in `package.json`. The local verification must show
a good signature. To check the published release:

```sh
gh release verify v<version> -R joeseverino/jseverino.com
gh release download v<version> -R joeseverino/jseverino.com -p '*.tar.gz'
gh attestation verify jseverino.com-v<version>.tar.gz -R joeseverino/jseverino.com
```

## 5. Cloudflare deploy verification

What `mise run deploy:verify` cannot see is a real browser session. After a
deploy, open the site in a clean browser profile or with extensions disabled and
confirm that Cloudflare Web Analytics and the Turnstile challenge create no
first-party errors.

Browser-extension errors, including AdGuard content script messages, are not site
release failures unless they reproduce with extensions disabled.

**HAR audit.** The header checks confirm responses carry the headers; a HAR
audit confirms those headers do not break a real browser session under the
full third-party load. Run it after any change to
[`bin/build-csp.ts`](../bin/build-csp.ts) or
[`public/_headers`](../public/_headers), and before touching the Trusted Types
exemption for `/contact/`. Capture a HAR from a clean browser profile for
`/`, `/contact/` (which loads Turnstile), and one writeup, then inspect each:

```sh
# Every status: all 2xx, with one 204 from /cdn-cgi/rum?
jq -r '.log.entries[] | .response.status' ./capture.har | sort | uniq -c

# CSP or Trusted Types reports sent: none
jq -r '.log.entries[]
  | select(.request.url | contains("/api/csp-report"))
  | "\(.response.status) \(.request.url)"' ./capture.har
```

A POST to `/api/csp-report` means the browser tripped the enforcing CSP or, on
`/contact/`, the Trusted Types report-only directive: the entry's
`request.postData.text` names the `effective-directive`, as does the matching
D1 row.

## 6. D1 and CSP reporting checks

After any change to [`cloudflare/d1.sql`](../cloudflare/d1.sql), apply it to
production ([safe to repeat](./Cloudflare.md#worker-configuration)), then
confirm the reports still arrive:

```sh
mise run d1:schema remote
mise run site csp --count
```

**Trusted Types on `/contact/`.** The page reports the directive in place of
enforcing it ([why](./Security.md#trusted-types)). To see whether Turnstile
still trips it, and whether anything first-party has joined it:

```sh
mise run site csp --directive require-trusted-types-for --limit 20
```

Promote it after about 7 days with no rows and a clean HAR audit
([§5](#5-cloudflare-deploy-verification)) of `/`, `/contact/` and one writeup:
remove the `/contact/*` override in [`public/_headers`](../public/_headers), so
the global policy, which enforces the directive, applies to the page.

## 7. SEO and accessibility spot checks

After deployment, on the homepage, the portfolio index, the top flagship writeup
and the contact page:

- PageSpeed Insights holds the homepage's scores on mobile and desktop
  ([External verification](./Security.md#external-verification)) when the change
  could affect rendering, headers, assets, or SEO.
- Google Search Console URL inspection uses the intended canonical URL.
- Rich Results Test detects Article or WebSite structured data where expected.
- `mise run site seo <url|path|slug>`, on a local build, shows the title,
  description, canonical URL and Open Graph image intended for the page.
- The sitedrift SEO panel on the final preview reports only understood,
  intentional DEV/LIVE differences.
- After an interaction or layout change, the
  [checks by hand](./Accessibility.md#validation) pass.
