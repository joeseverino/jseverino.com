# GitHub settings

The repository's merge rules, security features, Actions permissions, and the
`main` and `dist` rulesets are declared in [`.github/repo.json`](../.github/repo.json) and
checked against the live repository by `bin/github.ts`. The file is validated by
[`.github/repo.schema.json`](../.github/repo.schema.json) and holds no tokens or
ids. A pull request's preview is not a required check: its job runs
`main`'s code on the pull request's build, so it cannot judge a change to the
preview itself, and `main`'s deploy verifies the merged build before it serves it. The Cloudflare side of the same pattern is in [Cloudflare](./Cloudflare.md).

## What is declared

The file has five sections: `settings` (merge methods, branch cleanup, the
About text and topics), `security` (secret scanning, vulnerability alerts,
private vulnerability reporting, immutable releases, CodeQL default setup),
`actions` (SHA pinning and the default token), `variables` (Actions variables
by name) and `rulesets`. The schema's descriptions say why each value is what
it is. The `main` ruleset requires a pull request merged by squash, the
required status checks, CodeQL results with no error or high-severity alert,
and signed commits, and refuses force pushes and deletion. The `dist` ruleset
makes the branch append-only: it refuses force pushes, deletion and unsigned
commits, with no bypass actors.

The `main` ruleset has no bypass actors: every change to `main`, the owner's
included, goes through a pull request with the required checks green. On a repository
owned by a user, GitHub refuses its built-in Actions app as a bypass actor (it
is not installed on the repository), so no ruleset can let only the deploy move
`dist`. The deploy's `dist` job moves it by a fast-forward of commits GitHub
signs ([Dist branch](./Dist-Branch.md)), which the ruleset allows, and nothing
can rewrite or delete what it already holds.

CodeQL default setup and the ruleset's `code_scanning` rule change in the same
apply, default setup first: a rule or required check waiting on an analysis
that never runs blocks every pull request. Apply enables default setup with
`PATCH .../code-scanning/default-setup`, which queues the first analysis.

A new CI job that must gate merges is added to the ruleset's
`required_status_checks` in `.github/repo.json`, then applied.

## Running check, plan, and apply

| Command | Does |
|---|---|
| `mise run github check` | Read the live repository, print a table (`--json` for JSON), exit 1 on drift |
| `mise run github plan` | List the API calls an apply would make |
| `mise run github apply` | Print the plan; with `--yes`, make the calls, then re-check |

The token comes from `GITHUB_TOKEN`, then `GH_TOKEN`, then `gh auth token`, and
is never printed. It needs repository Administration: read for `check` and
`plan`, write for `apply`; a classic token with the `repo` scope covers both.

Apply changes only what `.github/repo.json` declares. Each ruleset is replaced
as a whole, matched by name, and one not declared is never touched. Unit tests drive all
three commands against an in-memory API
([`tests/unit/github.test.ts`](../tests/unit/github.test.ts)); nothing in the
repo calls GitHub on its own.
