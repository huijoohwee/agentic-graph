---
title: "agentic-graph Docs/Sheets/Slides Export"
id: "md:agentic-graph-docs-sheets-slides-prd-tad"
doc_type: "PRD-TAD-ADR-MVP-GTM"
version: "1.3.0"
date: "2026-12-31"
lang: "en-US"
owner: "docs.docs-sheets-slides-export"
local_rung: "dev-proven"
delivered_rung: "spec-complete"
lane: "authoring"
universal_scope: false
doc_path: "docs/documents/agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md"
guidelines_version: "1.4.0"
parent: "agentic-graph"
providers_in_scope: "google-primary, microsoft-fallback"
providers_deferred: "lark (see agentic-graph-risk-copilot-demo.md)"
frontmatter_contract: "required"
continuity_id: "PLAN-AGENTIC-GRAPH-DOCS-SHEETS-SLIDES-PRD-TAD-ADR-MVP-GTM"
worktree_id: "device-cba000d3779d--planning-v27"
agent_id: "codex-01a0940a"
guideline_revision: "2.7.0"
guideline_source: "https://github.com/huijoohwee/huijoohwee.github.io/blob/e8d2a10a8d3e5735c43edf350a22523df05fdf91/guidelines/prd-tad-adr-mvp-gtm-guidelines.md"
reviewed_source_revision: "7fb85741121d8c2886027e4a630d013ba91c1027"
previous_document_version: "1.2.0"
prd_revision: "1.3.0"
tad_revision: "1.3.0"
adr_revision: "1.3.0"
mvp_revision: "1.3.0"
gtm_revision: "1.3.0"
---

# agentic-graph Docs/Sheets/Slides Export

## Overview

agentic-graph now exposes a typed local stdio MCP operation,
`export.publish(artifact_id, kind, target_provider?)`, that reads a bounded,
repository-relative Markdown artifact and publishes it as a Google Sheet or
Slides presentation, or as a native `.xlsx` or `.pptx` file in Microsoft
OneDrive. Markdown remains authoritative: publication verifies the source SHA-256
before and after the provider call and never writes into the source artifact.

The deterministic runtime and mocked provider acceptance paths are implemented.
Real-account Google and Microsoft execution, the live 5-second p95 objective,
recipient permissions, and provider quota behavior remain **unproven** until a
bounded run is completed with operator-owned credentials. See
`agentic-graph-docs-sheets-slides-runtime-readiness.md`.

## User journey and workflow

### Journey: share an investor- or client-ready artifact

| Stage | User action | System behavior | End state |
|---|---|---|---|
| Trigger | Complete a Markdown AGENTIC_OS artifact | Git remains the artifact SSOT | Auditable source exists |
| Engage | Call `export.publish` | Validate request, path, frontmatter, content bounds, provider configuration, and ledger | Invalid work fails before mutation |
| Complete | Open the returned HTTPS URL | Create or update one provider artifact for the typed identity | Familiar Google or Microsoft surface |
| Return | Publish the same identity again | Resolve the latest successful ledger entry and update in place | No create-per-refresh clutter |

The export identity is exactly `(artifact_id, provider, kind)`. A spreadsheet
and a slide deck from the same Markdown file are distinct identities. Google
and Microsoft publications are also distinct identities.

### Product workflow

1. A caller invokes `export.publish` with a repository-relative `.md` or
   `.markdown` `artifact_id`, `kind="spreadsheet" | "slides"`, and an optional
   provider.
2. The local Node MCP server validates the request and reads at most the bounded
   artifact limit from inside `AGENTIC_OS_ROOT`. The artifact must begin with
   closed YAML frontmatter containing a non-empty `title`.
3. With the default `target_provider="google"`, the dispatcher attempts Google
   first. It may attempt Microsoft once only when Microsoft fallback is enabled,
   configured, and the Google failure is explicitly retryable/transient.
4. With explicit `target_provider="microsoft"`, only Microsoft is attempted and
   `fallback_used` remains `false`.
5. The adapter creates or updates one provider object, performs provider
   read-back verification, and returns its ID and HTTPS URL.
6. The dispatcher verifies that the source SHA-256 is unchanged, appends a
   hash-chained ledger entry, validates the result, and returns it to the MCP
   caller.

There is no same-provider retry. The hard maximum is two provider attempts:
Google once, then Microsoft once. A non-retryable Google error stops without
fallback. Partial provider objects created during a failed call are deleted on
a best-effort basis; a failure never records a `doc_id` or URL in the ledger.

## PRD

### Problem statement

agentic-graph analysis and financial-model outputs are source-visible Markdown, but
many investors and SME recipients work in Google Workspace or Microsoft Office.
Manual reformatting is repetitive and can detach a presentation or workbook
from its auditable source.

### User stories

- As a founder, I can publish a Markdown table to Google Sheets and Markdown
  slides to Google Slides with one typed MCP call.
- As a founder, I can explicitly request native Excel or PowerPoint output in
  my personal OneDrive.
- As an operator, I get a bounded Microsoft fallback only for an eligible Google
  failure, with `fallback_used` describing what actually happened.
- As an auditor, I can verify source immutability and the append-only identity
  chain without placing credentials in Markdown or Git.
- As a Canvas user, I retain separate connected Slide Deck and Financial Model
  Rich Media panels. Running the downstream deliverables Widget does not
  overwrite its source card, persists a reusable XLSX companion, and can invoke
  arbitrary approval-gated Slides/Sheets MCP profiles.

### Acceptance criteria and current proof state

| ID | Acceptance criterion | Current state |
|---|---|---|
| AC1 | Default publication creates/updates a real Google Sheet or Slides presentation, returns a resolvable URL within 5 seconds at p95, and does not modify the source AGENTIC_OS | Deterministic and mocked adapter coverage implemented; real account, URL, sharing, and p95 proof pending |
| AC2 | Eligible Google failure or explicit Microsoft selection creates/updates a native `.xlsx`/`.pptx` DriveItem and reports `fallback_used` accurately | Deterministic OOXML and mocked Graph coverage implemented; real OneDrive read-back and Office-open proof pending |
| AC3 | With no configured provider, return `PROVIDER_NOT_CONFIGURED` before outbound provider calls and write no provider ID to the ledger | Implemented and locally testable; current credential audit found no configured Google or Microsoft credentials |
| AC4 | Publishing the same `(artifact_id, provider, kind)` updates the same external object | Implemented through the verified ledger plus provider-side identity lookup; real-account repeat-run proof pending |
| AC5 | A corrupt or unwritable ledger cannot return an untracked success | Implemented fail-closed with hash-chain validation, an exclusive lock, and typed ledger errors |

Live-provider readiness must remain false until AC1 and AC2 each have a bounded
authenticated acceptance receipt. A unit or mock result must never be relabeled
as live proof.

### Success metrics

| Metric | Target | Evidence owner |
|---|---:|---|
| Calls per user export | 1 MCP call | MCP receipt |
| Provider attempts | ≤ 2, with no same-provider retry | Dispatcher tests and sanitized error details |
| Source modifications | 0 | Pre/post source SHA-256 |
| Incremental model/token cost | $0 | No model call in the export path |
| Google live latency | p95 ≤ 5 seconds | Bounded real-account acceptance run; currently unproven |
| Duplicate artifacts per identity | 0 | Ledger identity plus provider lookup/read-back |

### Scope

**Implemented in this increment**

- local stdio MCP registration and typed schemas for `export.publish`
- repository-safe Markdown ingest and source hash verification
- Google Sheets, Slides, and Drive REST adapters
- Google human OAuth refresh, direct access token, and constrained service-account auth
- deterministic Markdown table → XLSX and Markdown slides → PPTX conversion
- one slide grammar for the on-screen viewer, PDF, PPTX and Google Slides, owned by
  `grph-shared/src/presentation/slideSource.ts`
- native slide tables, charts with an embedded workbook (bars, lines, pies, and stacked, area, doughnut and scatter
  forms), pictures, video, speaker notes, review comments, transitions, timed advance, hidden slides and click steps
  with entrance effects, plus filling a finished brand template
- opening a PPTX: read as slide Markdown or as the layout model, checked, previewed, and its slides copied, moved,
  hidden, annotated or removed while every part this code does not know stays as it was
- PPTX download from the Canvas export menu and dashboards, `.pptx` import, a slide bar that edits the deck source,
  and a local `npm run export:deck` command, without an account
- one Word engine, owned by `grph-shared/src/document`, for export, import, tracked changes, comments and the page
  preview, with a DOCX download, a `.docx` import and a local `npm run export:document` command
- Microsoft personal-account delegated OAuth and Graph DriveItem upload/read-back
- Google-primary, Microsoft-fallback dispatch with a hard two-attempt cap
- hash-chained, append-only `FLEET.md` identity ledger and verification CLI
- sanitized provider failures and fail-closed ledger behavior
- existing Canvas Rich Media deliverables integration, separate output panels,
  source-card preservation, XLSX persistence, and arbitrary approval-gated MCP
  invocation

**Out of scope**

- Prod or Cloudflare deployment; this increment is Dev/local stdio only
- Lark/Feishu publication
- bidirectional editing or provider-to-Markdown reconciliation
- provider account creation, recipient sharing-policy automation, or secret storage
- formula generation beyond the source Markdown values represented by the
  deterministic converter
- claiming real-account or p95 readiness without authenticated receipts

### Dependencies and credentials

The implementation uses the existing Node MCP SDK server in `mcp/server.js`; it
does not introduce FastMCP or a separate export harness. The ledger and its CLI
are new components in this increment, not pre-existing infrastructure.

Google personal accounts use human OAuth (`access_token` or refresh-token
credentials). A service account is accepted only with an impersonated Workspace
user or `AGENTIC_OS_GOOGLE_SHARED_DRIVE_FOLDER_ID`; a generic My Drive folder ID
and a bare service-account key are not considered configured. Microsoft personal
accounts use delegated `Files.ReadWrite`
authorization and native OOXML generation followed by Graph DriveItem upload;
the runtime does not depend on a Graph workbook or PowerPoint editing API.

Credential values remain host-owned environment data. Canonical variable names
and setup modes are listed in the runtime-readiness runbook and `mcp/README.md`.

## TAD

### Architecture

```mermaid
flowchart TB
  Source["Repository Markdown artifact"] --> Tool["Local stdio MCP: export.publish"]
  Tool --> Reader["Bounded artifact reader + source SHA-256"]
  Reader --> Dispatch["Export dispatcher"]
  Dispatch -->|"primary"| Google["Google Sheets / Slides / Drive"]
  Dispatch -->|"eligible one-time fallback"| Microsoft["OOXML converter + Microsoft Graph DriveItem"]
  Google --> Verify["Provider read-back + source recheck"]
  Microsoft --> Verify
  Verify --> Ledger["Hash-chained FLEET ledger"]
  Ledger --> Result["Typed HTTPS result"]
```

All network calls are direct provider HTTPS REST calls made by the local Node
runtime. The external providers remain their own systems of record. The ledger
stores only identity and outcome metadata needed for auditing and stable
in-place target reuse. Because every call can create a provider revision and a
new ledger entry, the MCP tool correctly advertises `idempotentHint=false` and
`destructiveHint=true` even though the external object ID remains stable.

### Typed MCP contract

Input:

```json
{
  "artifact_id": "docs/example-financial-plan.md",
  "kind": "spreadsheet",
  "target_provider": "google"
}
```

`target_provider` defaults to `google`. Unknown fields fail validation.

Success:

```json
{
  "schema": "agentic-graph-export-publish/v1",
  "artifact_id": "docs/example-financial-plan.md",
  "kind": "spreadsheet",
  "provider": "google",
  "doc_id": "provider-object-id",
  "url": "https://provider.example/object",
  "url_or_file_id": "https://provider.example/object",
  "fallback_used": false,
  "source_sha256": "64-lowercase-hex-characters"
}
```

Errors are structured and provider details are sanitized and bounded. Provider
tokens, credential query parameters, response stacks, and raw secret-bearing
payloads are not returned. Important codes include `INVALID_EXPORT_REQUEST`,
`ARTIFACT_NOT_FOUND`, `ARTIFACT_INVALID`, `PROVIDER_NOT_CONFIGURED`,
`EXPORT_FAILED`, `LEDGER_CORRUPT`, `LEDGER_LOCK_TIMEOUT`, and
`LEDGER_WRITE_FAILED`.

### Provider behavior

#### Google

- Resolve a prior ledger ID, then fall back to a Drive `appProperties`
  identity lookup.
- Create at most one Google-native file for a missing identity.
- Sheets: parse the first bounded, non-fenced Markdown pipe table; update title,
  grid bounds, frozen header row, typed values, formats, and column widths.
- Slides: build the same PPTX that Microsoft receives and upload it in one Drive
  request that converts it and sets the filename. A deck above 5 MB is refused.
- Slides: read the presentation back and fail when its slide count differs from
  the uploaded deck, because a conversion that kept old content is not a success.
- Verify the final Drive file ID, MIME type, and non-trashed state.

#### Microsoft

- Parse bounded Markdown into deterministic native OOXML bytes.
- Spreadsheet output is one formatted worksheet with a frozen header, filter,
  typed numbers, percentages, and common currencies.
- Presentation output is a deterministic widescreen deck with named layouts and
  real placeholders. Private notes go to notes pages, never onto a slide.
- Only listed deck keys of the source header travel with a deck. Local pictures
  and videos are read below the repository root and typed by their bytes; nothing
  is downloaded. Anything left out comes back in the result's `findings`.
- Upload or replace the stable `.xlsx`/`.pptx` path through
  `PUT /me/drive/.../content`, then read the DriveItem back and verify its ID,
  MIME type, size, and non-deleted state.

### Ledger and stable identity

`FLEET.md` and `scripts/fleet.js` were introduced with this implementation.
Every machine entry includes its canonical payload hash and the previous entry
hash. Before a provider mutation, the dispatcher verifies the entire chain and
uses the most recent successful entry matching `(artifact_id, provider, kind)`.

Success entries contain the provider ID and HTTPS URL. Failure entries contain
an error code and must not contain a provider ID or URL. Missing credentials
return before a ledger entry is appended. A corrupt ledger, lock timeout, or
write failure is a typed failure rather than a silent observability gap. Both
publication-identity and ledger locks are cross-process, bounded, and recover
only a stale owner whose same-host process is demonstrably dead.

Chain corruption is detected before provider mutation. If an append fails after
an existing provider object was updated, the call still returns an error but
cannot roll that provider object back. A newly created object is eligible for
best-effort cleanup. Operators must resolve the ledger failure before retrying.

Real-account proof should set `AGENTIC_OS_EXPORT_FLEET_PATH` to a private temporary
ledger. This keeps account-specific IDs and URLs out of the committed repository
while preserving the same hash-chain verification path.

### Component inventory

| Layer | Component | Canonical owner | Status |
|---|---|---|---|
| Contract | MCP schemas, result/error validation, identity | `mcp/export-publish-contract.js` | Implemented |
| Ingest | Safe Markdown reader and source digest | `mcp/export-artifact-reader.js` | Implemented |
| Dispatch | Bounded primary/fallback orchestration | `mcp/export-publish-runtime.js` | Implemented |
| Auth | Google and Microsoft token resolution | `mcp/export-provider-auth.js` | Implemented |
| HTTP | Provider request/error sanitization | `mcp/export-provider-http.js` | Implemented |
| Adapter | Google Sheets/Slides/Drive | `mcp/export-google-adapter.js` | Implemented; live unproven |
| Adapter | Microsoft Graph DriveItem upload | `mcp/export-microsoft-adapter.js` | Implemented; live unproven |
| Conversion | Markdown tables to XLSX; shared theme, package and portable build helpers | `grph-shared/src/office/` | Implemented |
| Conversion | Word files: open, edit, check and save; Markdown both ways; page preview | `grph-shared/src/document/` | Implemented |
| Conversion | The same document code as one browser module without imports | `grph-shared/src/document/portable/document.mjs` | Implemented; Agentic Sheets is the first consumer |
| Review | Tracked changes in Markdown as plain `<ins>` and `<del>` elements | `grph-shared/src/markdown/trackedChanges.ts` | Implemented |
| Conversion | Slide grammar, layout model, lint, preview, PPTX reading, writing, checking and template filling | `grph-shared/src/presentation/` | Implemented |
| Conversion | Office packages and their XML, shared by slides and documents | `grph-shared/src/office/officeParts.ts`, `grph-shared/src/office/xmlTree.ts` | Implemented |
| Conversion | The same slide code as one browser module without imports | `grph-shared/src/presentation/portable/presentation.mjs` | Implemented; Agentic Sheets is the first consumer |
| Conversion | One deck file for both providers, with its header keys, media and findings | `mcp/export-deck.js` | Implemented |
| Ledger | Hash chain, lock, append, identity lookup | `mcp/export-ledger.js` | Implemented |
| CLI | Ledger verify/list commands | `scripts/fleet.js` | Implemented |
| CLI | Decks from Markdown, back to Markdown, checked, cut down or filled, offline | `scripts/export-deck.mjs` | Implemented |
| CLI | Word files from Markdown, back to Markdown, filled or settled, offline | `scripts/export-document.mjs` | Implemented |
| Canvas | Word item in the export menu and on the Mission and project dashboards | `canvas/src/features/markdown-workspace/main/exports/exportDocx.ts` | Implemented |
| Conversion | Excel files: read as Markdown tables, and written with one sheet for each table | `grph-shared/src/office/workbookMarkdown.ts` | Implemented; formulas keep their results |
| Canvas | Excel item in the export menu | `canvas/src/features/markdown-workspace/main/exports/exportXlsx.ts` | Implemented |
| Canvas | Word, PowerPoint and Excel files open as Markdown | `canvas/src/features/markdown-workspace/workspaceImport/localImportOffice.ts` | Implemented |
| Canvas | Review bar for tracked changes in the Viewer | `canvas/src/features/markdown-workspace/main/viewer/WorkspaceReviewBar.tsx` | Implemented |
| Canvas | PowerPoint item in the export menu and on the Mission and project dashboards | `canvas/src/features/markdown-workspace/main/exports/exportPptx.ts`, `canvas/src/components/DashboardCanvas/dashboardDeck.ts` | Implemented |
| Canvas | One page size and one cover rule for the screen, the PDF and the exported file | `canvas/src/features/markdown/ui/FittedSlide.tsx` | Implemented |
| Canvas | Slide bar that edits the deck source in the Presentation view | `canvas/src/features/markdown/ui/PresentationSlideBar.tsx` | Implemented |
| CLI | Single publication and bounded live verifier | `scripts/export-publish.mjs`, `scripts/verify-export-live.mjs` | Implemented; live blocked without credentials |
| MCP registry | Tool metadata and stdio execution route | `mcp/local-tool-contract.js`, `mcp/server.js` | Implemented |
| Canvas | Separate Rich Media deliverables + optional external MCP | `canvas/src/components/StoryboardWidgetCanvas/runtime/storyboardWidgetWorkflowRichMediaDeliverablesRun.ts` | Existing integration retained and hardened |
| Proof | Real Google/Microsoft account receipts and p95 sample | Private proof ledger + operator evidence | Pending credentials |

### Quality and security invariants

- Markdown and YAML frontmatter are data, never a credential store.
- The reader rejects traversal, absolute paths, external symlinks, oversized
  artifacts, malformed frontmatter, and sensitive credential-like frontmatter
  keys.
- Provider configuration is checked before outbound provider calls.
- Every token and provider response, including its body, has a finite timeout.
- No provider call or ledger write may change the source Markdown.
- Google-to-Microsoft fallback is bounded and eligibility-based; there is no
  loop and no same-provider retry.
- Provider messages are redacted and bounded before they reach the MCP result.
- A newly created partial provider object is cleaned up on a failed verification
  path when the provider permits it.
- The ledger is fail-closed and append-only. Operators verify it rather than
  hand-editing machine entries.
- Export is local/Dev functionality. This PRD authorizes no Prod or Cloudflare
  deployment.

### Deployment and rollback

The implementation ships on the local stdio MCP surface. Runtime activation is
by environment-provided credentials; source code contains no account secrets.
Microsoft fallback can be disabled with
`AGENTIC_OS_EXPORT_MICROSOFT_FALLBACK_ENABLED=false`. Removing credentials disables
the corresponding provider without a data migration. Existing external files
remain provider-owned.

No Prod, Pages, Worker, or Cloudflare deployment is part of this increment.

## Architectural decisions

### ADR-1 — Google-native primary

**Status:** Accepted.

Use direct Google Drive, Sheets, and Slides APIs as the default link-oriented
recipient surface. Personal-account use requires human OAuth. Service-account
execution is limited to delegated-user or explicit shared-drive-folder setups;
it is not presented as a frictionless substitute for personal account consent.

**Amended in 1.2.0.** Slides no longer use Slides API edit requests. That path was a
second deck builder: it lost tables and layouts and could print speaker notes on a
visible slide. Drive now converts the one PPTX. Google documents conversion when a file
is created; replacing the content of an existing converted file is checked by the
slide-count read-back and stays unproven until a live run.

### ADR-2 — Native Office fallback through DriveItem upload

**Status:** Accepted.

Generate deterministic OOXML locally and upload it to personal OneDrive using
Microsoft Graph. This produces real `.xlsx` and `.pptx` files without assuming
a general-purpose Graph PowerPoint editor or relying on a workbook API for file
creation.

### ADR-3 — File ledger instead of a new datastore

**Status:** Accepted.

Use a hash-chained append-only Markdown ledger for low-volume local operation.
Keep live account proof in an isolated ledger path so account IDs and URLs are
not committed. A future multi-writer service would require a transactional
store and is outside this increment.

### ADR-4 — One slide writer, shared as a sealed file

**Status:** Accepted in 1.3.0.

`grph-shared/src/presentation/` is the only owner of slide layout, lint, preview and
of reading and writing PowerPoint files. Agentic Sheets needs the same code offline, but a package dependency
would be a cycle: this repository depends on Agentic Base, which embeds Agentic Sheets.
The code is therefore also committed as one module without imports. A consumer pins it by
revision and SHA-256 digest and never edits it. A test rebuilds the file and fails when it
is out of date.

## Traceability

```text
AC1 -> export-publish-runtime + Google adapter -> mocked tests + pending live Google receipt
AC2 -> shared OOXML + Microsoft adapter -> archive/Graph tests + pending live Microsoft receipt
AC3 -> provider configuration gate -> zero-outbound-call test
AC4 -> typed identity + ledger/provider lookup -> repeat-publication tests
AC5 -> ledger parser/lock/append -> tamper and write-failure tests
```

## References

- [Agentic Office product plan](prd-tad-adr-mvp-gtm-agentic-office.md): owns the product name, joint demo and offer; this plan owns the file engines and publishing
- `mcp/README.md`
- `docs/documents/agentic-graph-api-document.md`
- `docs/documents/agentic-graph-docs-sheets-slides-runtime-readiness.md`
- [Google Sheets API](https://developers.google.com/workspace/sheets/api/reference/rest)
- [Google Slides API](https://developers.google.com/workspace/slides/api/reference/rest)
- [Google Drive files](https://developers.google.com/workspace/drive/api/reference/rest/v3/files)
- [Google OAuth for web-server applications](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Microsoft Graph upload or replace file contents](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content?view=graph-rest-1.0)
- [Microsoft Graph DriveItem](https://learn.microsoft.com/en-us/graph/api/resources/driveitem?view=graph-rest-1.0)

## Planning revision — reference implementation

All five roles below consume `PLAN-AGENTIC-GRAPH-DOCS-SHEETS-SLIDES-PRD-TAD-ADR-MVP-GTM@1.3.0`. Existing source and runtime observations retain their original revisions and scope; this documentation update renews no deployment or demand evidence. The guideline is [v2.7.0](https://github.com/huijoohwee/huijoohwee.github.io/blob/e8d2a10a8d3e5735c43edf350a22523df05fdf91/guidelines/prd-tad-adr-mvp-gtm-guidelines.md); the shared maturity rubric loads on demand.

| Role | Owning content at this revision |
|---|---|
| PRD | [PRD](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#prd) |
| TAD | [TAD](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#tad) |
| ADR | [Architectural decisions](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#architectural-decisions) |
| MVP | [MVP — reference implementation](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#mvp--reference-implementation) |
| GTM | [GTM — reference implementation](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#gtm--reference-implementation) |

## MVP — reference implementation

Reuse the minimum scope, acceptance conditions and component owners identified above. The demonstration must follow the documented entry, permitted action, durable outcome and readback, including its stated failure/recovery path. Use `npm run check` for its actual coverage and the named feature checks in the specification; attach exact source, command, result and authoring/mirror/delivery surface to each VCC before advancing readiness. A source locator or structural check alone proves no user outcome.

Record the observed steps and elapsed time against the existing TTV target. If no target or invocation is stated, the demonstration remains unverified until the document owner supplies it. All four experience criteria are **unassessed** in this authoring review: Core Requirements & Functionality, Innovation & Theme Alignment, Technical Execution & Integration, and Usefulness & Agentic Experience. No scored user observation is attached to this revision; the document owner must capture a timed pilot and criterion-specific evidence.

## GTM — reference implementation

Use the stated persona and pain hypothesis to test one priced pilot in the existing user environment. Keep the documented free/self-serve workflow as the comparison; additional hosting, channels or agent roles require an evidenced constraint or buyer need. Record the buyer’s workaround, frequency, accepted outcome, offered price, observed response and support minutes before ranking a commercial winner. Demand, collected payment and repeat use remain unvalidated by this documentation review; mechanism evidence keeps its narrower original scope. Measure tokens, cash expense and maintenance separately for each proposed deployment model. Feed actual pilot outcomes into a successor Context using the shared four-column planning record.

## Planning gaps — reference implementation

Source review is bounded to repository `7fb85741121d8c2886027e4a630d013ba91c1027`. Confirmed: these referenced artifacts exist at that revision: [`mcp/server.js`](https://github.com/huijoohwee/agentic-graph/blob/7fb85741121d8c2886027e4a630d013ba91c1027/mcp/server.js), [`scripts/fleet.js`](https://github.com/huijoohwee/agentic-graph/blob/7fb85741121d8c2886027e4a630d013ba91c1027/scripts/fleet.js), [`mcp/export-publish-contract.js`](https://github.com/huijoohwee/agentic-graph/blob/7fb85741121d8c2886027e4a630d013ba91c1027/mcp/export-publish-contract.js). Their existence does not confirm every behavior asserted by the specification.
Experience observations, current VCC execution and buyer/payment evidence are unverified here. This is a bounded planning update, not a full-guideline conformance verdict; historical conformance percentages above apply only to their recorded profile and revision.
