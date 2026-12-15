# Cloudflare

The site runs on Cloudflare: one Worker with static assets, built by Astro's
Cloudflare adapter, one D1 database, Turnstile, and the zone in front of it. The
repo holds the Worker's config ([`cloudflare.config.ts`](../cloudflare.config.ts)) and a
desired-state file for the zone and account.
[`bin/cloudflare.ts`](../bin/cloudflare.ts) checks the live state against it and
applies the difference.

## What runs where

| Layer | Lives in | Applied by |
|---|---|---|
| Response headers, cache rules | [`public/_headers`](../public/_headers) | every deploy |
| Redirects | [`public/_redirects`](../public/_redirects) | every deploy |
| Which requests start the Worker, 404 and trailing-slash handling, D1 binding, compatibility date | [`cloudflare.config.ts`](../cloudflare.config.ts) | every deploy |
| Contact form, CSP reports | [`src/pages/api/`](../src/pages/api/), handlers in [`src/lib/api/`](../src/lib/api/) | every deploy |
| Preview proxy | [`src/integrations/sitedrift-route.ts`](../src/integrations/sitedrift-route.ts) | every deploy |
| Zone settings, HSTS, DNSSEC, bot management, client-side security, WAF custom rules, rate limit | [`cloudflare/zone.json`](../cloudflare/zone.json) | `mise run cloudflare apply` |
| API Shield, Turnstile hostnames | [`cloudflare/zone.json`](../cloudflare/zone.json) | `mise run cloudflare apply` |
| Preview Access application and its Service Auth policies | dashboard (checked by `cloudflare check`, never applied) | [Preview access](#preview-access) |
| The D1 database, the Turnstile widget, the Worker's secret and custom domain, Web Analytics | dashboard or `cf` | by hand ([Standing up the Worker](#standing-up-the-worker)) |

[`cloudflare/zone.json`](../cloudflare/zone.json) is validated by
[`cloudflare/zone.schema.json`](../cloudflare/zone.schema.json), whose
descriptions say why each value is what it is. It holds no account or zone ID:
the tool looks both up from the zone name at runtime.

### Worker routing

Every page is prerendered and served as a static asset without starting the
Worker. `runWorkerFirst` in [`cloudflare.config.ts`](../cloudflare.config.ts) sends only
`/api/*` and `/__sitedrift/*` to it, the routes that set `prerender = false`.
`notFoundHandling: "404-page"` answers a miss anywhere with the root
`404.html`, which carries the same policy as every page, and
`htmlHandling: "auto-trailing-slash"` redirects `/about` to `/about/` with a
307. Static asset requests are not billed as Worker requests.

The adapter's Vite plugin writes the build as Cloudflare's Build Output under
`.cloudflare/output/v1/`: the Worker's config and bundle, and the static site in
`workers/default/assets/`, which `astro preview` serves and `cf` deploys
([`src/lib/build-output.ts`](../src/lib/build-output.ts) names the paths).
[`bin/build-csp.ts`](../bin/build-csp.ts) writes the
Content-Security-Policy into the built `_headers` at build time, so it does not
depend on the Worker. The assets layer applies `_headers` to static assets only,
so [`src/middleware.ts`](../src/middleware.ts) gives every response the Worker
renders the `/*` rule's security headers, with a policy that has no hashes.

[`check-headers.ts`](../tests/audits/check-headers.ts) (`mise run built:headers`) fails if
the built `_headers` has a leftover placeholder, lists a path twice, lacks a
`Content-Security-Policy` on `/*`, or lacks the detach-plus-set override on
`/contact/*`. The edge suite proves the routing and the headers under
`astro preview`, which serves the build in the local Workers runtime.

## Platform limits

| Feature | Limit | Used |
|---|---|---|
| WAF custom rules | 5, no regex | 5 of 5: 2 here, 1 derived to scope the rate limit, 2 made in the dashboard; none spare for an incident |
| Rate-limiting rules | 1 per zone; path and verified-bot fields only, so no host; per IP; 10 s period; 10 s block | 1: `/api/*`, 15 requests per 10 s, on the site's hostnames only |
| API Shield schema validation | Block is the only action | Block on `POST /api/contact` |
| Workers Rate Limiting binding | available to the Worker | unused: the contact and report handlers count in D1 |

Zone controls (WAF, rate limit, HSTS, API Shield) apply only to hostnames in the
zone, and workers.dev is outside it. The Worker therefore has no workers.dev
production alias (`workersDev: false` in [`cloudflare.config.ts`](../cloudflare.config.ts)),
and its preview URLs sit behind Access.

## Preview access

Every uploaded version and every pull request's alias gets a preview URL of
the form `<version or alias>-jseverino.severino.workers.dev`
(`PREVIEW_HOST_SUFFIX` in
[`src/lib/site-config.ts`](../src/lib/site-config.ts)). One self-hosted Access
application on `*-jseverino.severino.workers.dev` covers them all, and they are
reachable only with a service token. The application holds Service Auth policies alone (decision `non_identity`, include
rules that name service tokens), with two tokens:

- **CI.** The `preview` workflow's `preview` job and the `deploy` workflow's
  `production` job send
  `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` to the version they
  verify. [`bin/lib/access.ts`](../bin/lib/access.ts) attaches them only to
  `https` hosts of one label plus `PREVIEW_HOST_SUFFIX`.
- **Review.** The second token is how a person opens a preview; it is held
  outside this repository.

[`public/_headers`](../public/_headers) adds `X-Robots-Tag: noindex` to every
response from `https://:label.:subdomain.workers.dev/*`, so a preview URL that
leaks is still kept out of search indexes; `https://jseverino.com/` is
unaffected.

`zone.json` declares `preview.accessPolicy: "service-auth-only"`. `cloudflare check`
finds the application by that wildcard and reports a missing application, or
any other policy on it (an email, a group, everyone, or no policy), as a manual
item and exits 1. Apply never edits Access: fix it in Zero
Trust → Access → Applications. Create and rotate each token under Zero Trust →
Access → Service credentials. A rotated CI token goes into the repository
secrets, and the review token wherever it is held.

## WAF rules

Rules live in `zone.json`, each with a ref `jseverino-com-<id>`. Apply creates,
updates, or deletes only rules carrying that prefix; a rule added by hand in
the dashboard during an incident is never touched.

Other applications share the zone, so no rule may match beyond the site.
`hosts` in `zone.json` names the site's hostnames once, and a rule's
`expression` names none: the tool sends every rule as
`(http.host in {<hosts>} and (<expression>))`.

| Rule | Blocks |
|---|---|
| `api-request` | anything but `POST` under `/api/`; `/api/contact` without `application/json`; `/api/csp-report` without `application/csp-report`, `application/reports+json`, or `application/json` (a `; charset` suffix is fine) |
| `sitedrift-production` | `/__sitedrift*` (the route already 404s in production; this stops it at the edge) |

The rate limit (`rateLimit`, `api-rate`) is the zone's single rate-limiting
rule. On the Free plan its expression may use only path and verified-bot
fields, so it cannot name a host. Apply therefore derives one more custom rule
from `hosts`, `api-rate-hosts`: a skip of the `http_ratelimit` phase for
`(not http.host in {<hosts>})`, so the rate limit counts `/api/*` only on the
site's hostnames. It is never written in `zone.json`, and `firewall` accepts
no skip action, so no declared rule can skip anything.

`cloudflare check` reports the custom rules in use, dashboard rules and the
derived rule included, against the platform limit as `rule budget`. The zone
uses all 5, so an incident has no free slot: free one by deleting a rule made
in the dashboard, or block addresses with IP Access Rules, a separate product
that does not count against this limit.

## API Shield

[Schema validation](https://developers.cloudflare.com/api-shield/security/schema-validation/)
checks a request body against an OpenAPI 3 schema at the edge, before the
Worker runs. `POST /api/contact` is bound to
[`contracts/contact.openapi.json`](../contracts/contact.openapi.json)'s
`ContactSubmission` schema, which `mise run sync:contact-openapi` derives from
[`contracts/contact.v1.json`](../contracts/contact.v1.json); it refuses unknown
properties (`additionalProperties: false`) and documents each response shape.
`POST /api/csp-report` has no schema: browsers shape legacy CSP reports and
Reporting API reports differently, so a schema would refuse real ones. The
action is Block, the only one offered, so a non-compliant payload costs no
Worker compute. The binding is declared as `schemaValidation` in `zone.json`.

## Features that stay off

Each of these injects into or rewrites HTML after the build, adding markup the
build-time CSP hashes do not cover:

- **Rocket Loader** rewrites every script tag and loads them through its own
  script.
- **Email Obfuscation** injects a decoder script.
- **Server-Side Excludes** and **Automatic HTTPS Rewrites** rewrite HTML. Every
  URL the site emits is already `https`.
- **Cloudflare Fonts** rewrites font links. The site self-hosts its one font.
- **Zaraz** injects scripts.
- **Hotlink Protection** is redundant with `Cross-Origin-Resource-Policy`.

Speed Brain stays on. It prefetches likely next pages through a
`speculation-rules` response header, which adds no markup.

HTML is cacheable: it is static and the policy is the same on every request.

`browser_cache_ttl` is `0` (respect existing headers). Any other value overrides
shorter origin TTLs, such as the 1 hour `_headers` sets for `/favicon.ico` and
`/assets/icons/*`.

## Bot management

`botManagement` in `zone.json` declares the zone's `bot_management` settings.
`enable_js` is `false`: JavaScript Detections inject an inline script with
per-request values into HTML, and a static hash CSP cannot cover it. Turning Bot
Fight Mode off in the dashboard leaves JavaScript Detections on; only
`enable_js: false` turns them off, so the setting is declared. `fight_mode` is
`false` because Bot Fight Mode challenges datacenter IPs. CI's deploy
verification also targets each version's own preview URL on workers.dev,
outside the zone. Neither setting can skip paths.

`ai_training`, `ai_search`, and `ai_user` are the three AI crawler policies on
the Security → Bots page. The endpoint accepts only a PUT and resets every field
the PUT leaves out. Apply therefore sends the declared fields over the live
values of `ai_bots_protection`, `content_bots_protection`, and
`crawler_protection`, so dashboard changes to those three survive an apply.

## Client-side security

`pageShield` in `zone.json` declares the zone's Client-Side Security (Page
Shield) settings, with `enabled` `false`. Its script monitor adds a
`Content-Security-Policy-Report-Only` header to a sample of HTML responses,
with `script-src 'unsafe-inline' 'unsafe-eval'` and `connect-src 'none'`, and
Cloudflare cannot drop that header while monitoring is on. Every script the
page loads violates it, the site's own `/_astro/` modules included, and each
violation is a DevTools issue that costs the sampled page its Lighthouse
best-practices points. The site's enforced policy already blocks and reports
any script it does not allow ([Violation reports](./Security.md#violation-reports)).
The endpoint is `PUT /zones/:zone/page_shield`, which the Zone Settings
permission covers.

## Turnstile

The contact handler ([`src/lib/api/contact.ts`](../src/lib/api/contact.ts))
accepts a token only when siteverify reports `success`, the hostname
`jseverino.com` (`SITE.domain`), and the action `contact` (the contract's
`turnstileAction`, sent by the widget as `data-action`). The widget's allowed
hostnames are `turnstile.domains` in `zone.json`, set by apply, and name the
same host. A token solved anywhere else, a preview deployment included, fails
verification.

## Web analytics

The zone injects the Web Analytics beacon into each HTML response, and the
site emits none of its own. The beacon is an external script the CSP allows by
host (`static.cloudflareinsights.com` in `script-src`, `cloudflareinsights.com`
in `connect-src`), so it needs no hash.

## Running check, plan, and apply

The token comes from `CLOUDFLARE_API_TOKEN` only, and the tool never prints it.
Keep the tokens in 1Password and pass them per command:

```sh
CLOUDFLARE_API_TOKEN="op://<vault>/<read token item>/credential" op run -- mise run cloudflare check
CLOUDFLARE_API_TOKEN="op://<vault>/<read token item>/credential" op run -- mise run cloudflare plan
CLOUDFLARE_API_TOKEN="op://<vault>/<edit token item>/credential" op run -- mise run cloudflare apply --yes
```

`check` prints a table (`--json` for JSON) and exits 1 on drift. `plan`
lists the calls an apply would make. `apply` without `--yes` is the plan; with
it, apply makes the calls, re-checks, and exits 1 if anything is left, which
includes items only a person can fix.

Scope both tokens to the one zone and the one account. A client IP filter on a
token lists IPv4 addresses: the client connects over IPv4 first.

| Resource | Permission | check / plan | apply |
|---|---|---|---|
| Zone | Zone | Read | Read |
| Zone | Zone Settings | Read | Edit |
| Zone | DNS (DNSSEC) | Read | Edit |
| Zone | Zone WAF (custom rules, rate limit) | Read | Edit |
| Zone | API Gateway (schema validation) | Read | Edit |
| Zone | Bot Management | Read | Edit |
| Account | Access: Apps and Policies | Read | Read |
| Account | Turnstile | Read | Edit |

Unit tests drive all three commands against an in-memory API
([`tests/unit/cloudflare.test.ts`](../tests/unit/cloudflare.test.ts)).

## After an apply

```sh
curl -sI https://<alias>-jseverino.severino.workers.dev/   # 302 to the Access login
curl -s -o /dev/null -w '%{http_code}\n' https://jseverino.com/api/contact          # 403 (GET)
curl -s -o /dev/null -w '%{http_code}\n' https://jseverino.com/.env                 # 403
curl -sI https://jseverino.com/assets/icons/favicon.svg | grep -i cache-control      # max-age=3600
mise run deploy:verify
```

Then run `mise run cloudflare check` until it exits 0.

The repository's own settings follow the same check, plan, and apply pattern in
[GitHub Settings](./GitHub-Settings.md).

## Standing up the Worker

CI deploys every version after the first. These steps run once, by hand and in
order, for a new account or a fresh instance of the site. The `cf` commands
run through `mise exec --`, which puts the lockfile's `cf` on the `PATH`.

1. **The D1 database.** Create it under the name the `DB` binding gives in
   [`cloudflare.config.ts`](../cloudflare.config.ts), then apply the schema:

   ```sh
   mise exec -- cf d1 create --name jseverino-contact
   mise run d1:schema remote
   ```

2. **The Turnstile widget.** Add one widget for `jseverino.com` (Turnstile →
   Add widget). Its site key is public: put it in `variables` in
   [`.github/repo.json`](../.github/repo.json) and run `mise run github apply
   --yes` ([GitHub Settings](./GitHub-Settings.md)). Its secret key goes only to
   the Worker, in step 4.
3. **The deploy credentials.** The `preview` and `deploy` workflows read
   `CLOUDFLARE_API_TOKEN` from the `production` environment's secrets and
   `CLOUDFLARE_ACCOUNT_ID` from the repository variables. Scope the token to
   this account: Workers Scripts edit, plus D1 read so `cf` can resolve the
   database by name. Create the CI service token ([Preview access](#preview-access))
   and store it as the `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`
   secrets.
4. **The first deploy.** `cf workers versions create` needs a Worker that
   exists, and a secret cannot be set on a Worker that does not exist yet, so
   the first deploy carries the secret itself:

   ```sh
   mise run build
   TURNSTILE_SECRET_KEY="op://<vault>/<turnstile item>/credential" op run -- sh -c 'jq -n "{TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY}" | mise exec -- cf deploy --prebuilt --secrets-file /dev/stdin'
   ```

   Later versions inherit the secret. Rotate it by running the same two
   commands, which deploy a new version carrying the new value.
5. **The custom domain.** A Worker custom domain cannot be attached while the
   hostname has another DNS record, so delete any record for `jseverino.com`
   first (DNS → Records). Then attach `jseverino.com` to the `jseverino`
   Worker (Workers & Pages → `jseverino` → Settings → Domains & Routes → Add →
   Custom domain).
6. **The preview Access application.** Before CI's first preview, add the
   self-hosted Access application on `*-jseverino.severino.workers.dev` with a
   Service Auth policy for each token ([Preview access](#preview-access)). Its
   only destination is that public hostname: with an empty private IP row in
   the form, the dashboard refuses to save it.
7. **The zone.** Run `mise run cloudflare apply --yes`, then
   `mise run cloudflare check` until it exits 0, its `preview` and `turnstile`
   rows included ([Running check, plan, and apply](#running-check-plan-and-apply)).
8. **Verify.** Run `mise run deploy:verify` against production.

## Worker configuration

[`cloudflare.config.ts`](../cloudflare.config.ts) is the source of truth for the Worker: its
name (from `SITE.worker` in [`src/lib/site-config.ts`](../src/lib/site-config.ts)),
compatibility date, bindings, asset handling and observability. Astro's adapter
adds the entrypoint at build time.

| Name | Kind | Set in | Read by |
|---|---|---|---|
| `DB` | D1 binding to `jseverino-contact` | `cloudflare.config.ts` | [`src/lib/api/contact.ts`](../src/lib/api/contact.ts), [`src/pages/api/csp-report.ts`](../src/pages/api/csp-report.ts) |
| `TURNSTILE_SECRET_KEY` | Worker secret | the first deploy, and each rotation ([Standing up the Worker](#standing-up-the-worker)) | [`src/lib/api/contact.ts`](../src/lib/api/contact.ts) |
| `PUBLIC_TURNSTILE_SITE_KEY` | public build variable | the repository variable in [`.github/repo.json`](../.github/repo.json), which CI's `build` job reads | [`src/components/ContactForm.astro`](../src/components/ContactForm.astro) |

The D1 binding carries no ID: at deploy, `cf` looks the database up by name in
the account and binds it, so the public file holds no account
resource ID. `site contact` and `site csp` read the same name from there. The
database holds two tables, `contact_submissions` and `csp_reports`, described
in [Security](./Security.md#d1-schema). Their schema is
[`cloudflare/d1.sql`](../cloudflare/d1.sql); every statement is
`IF NOT EXISTS`, so re-applying it after a change adds only what is new:

```sh
mise run d1:schema remote   # production
mise run d1:schema local    # local, for mise run preview
```

The task runs `cf d1 raw`, which takes a database ID. Locally that is the ID
Miniflare gives a D1 binding that names none, `DB-jseverino`, the database
`astro dev` and `astro preview` bind under `.cloudflare/state/`.

`TURNSTILE_SECRET_KEY` never appears in the repository, the build output, or
the public site. It is declared with `bindings.secret()`, so the generated
types declare it and the local runtime reads it from `.env`. For local work,
a gitignored `.env` holds Turnstile's test keys
([Development, Setup](./Development.md#setup)); `astro dev` and
`mise run preview` read it. The build reads no other variable and no GitHub
token.

The adapter's Vite plugin writes the `Env` interface and the Workers runtime
types for that compatibility date into `.cloudflare/types/index.d.ts` whenever
Astro loads its config: `astro sync`, `astro dev` and `astro build`. The file
is gitignored, and every task that type-checks starts with one of those, so the types follow every config or `workerd` change.
[`tsconfig.worker.json`](../src/tsconfig.worker.json) compiles the on-demand routes
under them, apart from the Node and DOM program.
