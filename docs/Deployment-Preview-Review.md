# Deployment preview review

Every pull request's preview of `jseverino.com` carries a compact
[sitedrift](https://github.com/joeseverino/sitedrift) review layer. The preview
is a version of the `jseverino` Worker on its workers.dev preview URL
([Preview access](./Cloudflare.md#preview-access)); it is DEV, and the current
`https://jseverino.com` release is LIVE.
[Sitedrift's README](https://github.com/joeseverino/sitedrift#readme) lists every
mode and check the layer offers.

## What the preview shows

DEV and LIVE side by side on the same route and scroll position, each page
interactive under a compact review bar. This preview's one change is the
primary brand token, red in place of navy:
[`branding-engine`](https://github.com/joeseverino/branding-engine) regenerates
the marks, header wordmark, interface color and social cards from it, and the
split shows how far the change reaches.

![Red DEV beside navy LIVE, every brand surface changed and the layout aligned](./images/sitedrift-brand-demo/red-vs-live-split.png)

## Repository integration

No separate review server exists. Once `ci` passes, the `preview` workflow
wraps the build `ci` gated in the sitedrift viewer and uploads it as a Worker
version tagged with the commit. Its `deploy` check on the commit names the
version's own URL, which never moves, and the branch alias, which follows the
next push.

The build is the same for production and a preview. The `preview` workflow's
`preview` job wraps it afterwards with `mise run preview:wrap`
([`bin/wrap-preview.ts`](../bin/wrap-preview.ts)), which:

1. refuses the Build Output unless Cloudflare's own reader accepts it (no field
   it does not know, no symlink) and it holds the one `jseverino` Worker and no
   Container, since `cf` reads that tree beside the Cloudflare token;
2. calls sitedrift's `installCloudflarePreview` on the build's assets, with the
   origin and owner from [`src/lib/site-config.ts`](../src/lib/site-config.ts),
   to install the DEV-versus-LIVE review shell and keep the original pages
   under `__sitedrift_source/`;
3. runs [`bin/build-csp.ts`](../bin/build-csp.ts) again from
   `.cloudflare/output/_headers.template`, so the policy hashes the viewer's inline tags,
   which carry the same `__CSP_INLINE__` marker as the site's.

The job then uploads and verifies the version;
[`preview.yml`](../.github/workflows/preview.yml)'s comments give the sequence.

The on-demand route the viewer reads LIVE through, and its guards, are in
[Security](./Security.md#preview-review-route).

## Production invariant

Production is never wrapped. The `production` job ships the build as `ci`
left it and never runs the wrap, and `installCloudflarePreview` itself leaves
the output unchanged unless `WORKERS_CI=1` names a branch other than `main`.

`mise run checks:unit` runs the deploy's own wrap on simulated outputs
([`tests/unit/wrap-preview.test.ts`](../tests/unit/wrap-preview.test.ts)) and
asserts that a feature branch receives the wrapper, with the CSP filled again,
while `main` stays the original Astro document.

## Review procedure

1. Open the version URL the commit's `deploy` check names. The branch alias shows
   the same interface, and can move to a newer build mid-review.
2. Confirm DEV Solo mode renders the intended branch.
3. Switch DEV/LIVE and inspect the same route.
4. Use Split with linked scrolling for layout and content review.
5. Use Overlay/Diff for pixel-level changes.
6. Open each status badge and review response/load deltas.
7. Open SEO and compare title, description, canonical, snippet, and checks.
8. Check navigation, menus, scrolling, desktop Chromium, and mobile WebKit.
9. Keep browser-local notes free of sensitive information.
10. Confirm the production guard before merging to `main`.

## Dependency updates

Renovate opens each sitedrift update in a pull request of its own
([Dependencies](./Dependencies.md#updates)). It changes both the build's HTML
transform and the edge proxy, so review the upstream release notes and the pull
request's preview before merging.

## Related docs

- [Architecture](./Architecture.md)
- [SEO](./SEO.md)
- [Release Checklist](./Release-Checklist.md)
- [Security](../.github/SECURITY.md)
