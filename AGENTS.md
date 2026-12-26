# agentic-graph agent rules

Applies to people and agents on any model, provider, editor or device.
Git and GitHub are the only coordination state. Make the smallest change that works.

## Start

- `git fetch origin`, then branch `agent/<device>/<scope>` from `origin/main` in its own registered worktree.
- One scope has one branch, one PR and one writer. Stop if an open PR owns the scope. Hand off by commit SHA.
- PR frontmatter declares `action`, `scope`, `actor` and `base_sha`. Scope `#a.b` needs branch scope `a-b`.
- `$GITHUB_ROOT/agentic-graph` is the only canonical checkout and Dev runtime. It alone owns `main`.

## Work

- Fix the source owner, then regenerate derived files. Reuse before adding; remove replaced paths.
- Preserve unrelated changes. Stay in this repository unless the user expands scope.
- Names: `agentic-graph` for public paths, `agentic-*` for Cloudflare services, `AGENTIC_OS_*` and
  `/agentic-os/...` for internal protocol. Retired names stay only in migration tags and retirement evidence.
- Fresh clone: `npm ci`, then `npm -C canvas run prepare:linked-packages`.

## Check, cheapest first

1. Run the focused test.
2. Run `npm run ci:affected` before pushing.
3. If CI fails, reproduce that exact stage locally before pushing again.

Batch PR text edits with a push, because each edit reruns the gate.

## Land

- Push by branch name. Never push to `main` or use `--no-verify` or a raw object refspec.
  Stopped-writer commits use `npm run release:publish:immutable -- ...`.
- Merge only through a green `Integration Gate`.
- Finish with `npm run land`, then from canonical `npm run end -- --ref=<lane> --stopped`.
  Resolve a reported blocker and rerun the same command. Parking needs an explicit owner decision.

## Never without explicit owner approval

- Production, Cloudflare or mirror changes, or a new dependency or paid service. A merge is not a deploy.
- Releases use `.github/workflows/release.yml` and its protected `production` approval.
- One approval covers one named action. Record a restore point first and read the result back.

## Read only when needed

- CI scopes, handoff, runtime or release: the matching section of `docs/collaboration-runtime-contract.md`.
  Its YAML frontmatter is machine configuration.
- Merge conflicts: `docs/conflict-resolution.md`.
