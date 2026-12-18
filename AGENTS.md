# agentic-graph Contributor and Agent Routing

Applies to human contributors and all agents, models, providers, editors and devices. Use available repository-owned contracts; keep provider setup in adapters and report unsupported capabilities.

Before changing this repository, read and follow `docs/collaboration-runtime-contract.md` from its `# agentic-graph Collaboration Runtime Contract` heading onward (the opening YAML frontmatter is machine configuration that scripts parse; open it only to change CI scopes, timeouts or source registry) and `docs/conflict-resolution.md`.

- The primary checkout at `$GITHUB_ROOT/agentic-graph` is the only canonical Dev runtime owner; it must uniquely own `main` at fetched `origin/main` and pass the `turn:end` workspace check. Unrelated untracked drafts may remain in place. A linked `main` checkout elsewhere is not a canonical Dev substitute. Isolate each task in its own registered worktree, branch, semantic scope, and the shared AOS reservation.
- When another task owns that checkout, an already-created stopped-writer commit may be delivered only through `npm run release:publish:immutable -- ...`; the object lane must not switch or edit the checkout and must emit exact paired-SHA evidence.
- Fetch `origin` before starting and create `agent/<device>/<semantic-scope>` from `origin/main`.
- Never write the same branch from two devices; stop the sender before a commit-SHA handoff.
- Declare `/`, `#`, and `@` intent before editing.
- Stop when another active pull request owns the same semantic scope.
- Never push directly to `main`; integrate only through the required `Integration Gate`.
- Never use manual `git push --no-verify` or a raw object refspec; the repository-owned immutable publisher performs the bounded object gate and records its hook mode before remote CI.
- Work only in this Dev repository unless the user explicitly expands scope.
- Never deploy or modify a Prod mirror from a developer checkout. A protected green merge to `main` proves Dev integration only. `.github/workflows/release.yml` may prepare the exact `turn:end`-reviewed candidate, but forward Production remains blocked until the protected `production` environment records explicit human authorization for that candidate; every other Cloudflare or production mutation remains forbidden.
- Resolve conflicts in the upstream source owner; regenerate derived artifacts and remove stale duplicate paths.
- Use `agentic-graph` for public product paths and generated artifacts, `agentic-*` for deployable Cloudflare service identities, and `AGENTIC_OS_*` plus `/agentic-os/...` for internal runtime protocol names. Retired namespaces may remain only in immutable provider migration tags and bounded retirement or cleanup evidence; do not introduce new product or runtime dependencies on them.
- Preserve unrelated worktree changes and run the affected checks selected by the canonical collaboration contract before handoff.
- At chat end, finish the authorized work, publish through LAND, stop lane writers, and run `npm run end -- --ref=<lane> --stopped` from canonical. This calls the pinned Agentic OS END owner, which applies the committed profile and reports any missing approval or other blocker. Resolve that blocker and retry the same command; do not add routine head/effect overrides or run a second cleanup path. Production delivery remains separate. Parking requires an explicit owner decision. Cleanup retains branch refs and Git objects.
