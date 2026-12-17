---
title: "Agentic-Graph Reverse-Engineering Surface — PRD/TAD/ADR/MVP/GTM"
doc_type: "PRD-TAD-ADR-MVP-GTM"
version: "0.1.0"
date: "2026-11-11"
lang: "en-US"
owner: "Technical Writer function"
local_rung: "spec-complete"
delivered_rung: "undocumented"
lane: "authoring"
universal_scope: false
worktree_id: "workspace-root"
agent_id: "codex"
continuity_id: "PRD-TAD-ADR-AGENTIC-GRAPH-RE-SURFACE-001"
grounding_revision: "0.1.0"
prd_revision: "0.1.0"
tad_revision: "0.1.0"
adr_revision: "0.1.0"
mvp_revision: "0.1.0"
gtm_revision: "0.1.0"
guideline_revision: "3.4.0"
lifecycle_status: "proposed"
runtime_readiness_policy: "fail-closed"
---

# Agentic-Graph Reverse-Engineering Surface

**Join:** `PRD-TAD-ADR-AGENTIC-GRAPH-RE-SURFACE-001@0.1.0`.

This joined artifact defines the smallest honest reverse-engineering surface that can be built natively on the current `agentic-graph` stack without pretending to own native binary reversing, device forensics, or cloud-only analysis. It turns the repo's existing strengths into one productizable surface: bounded intake of local source artifacts or browser targets, deterministic structural analysis, evidence-backed findings, and replayable reports.

## Identity and opening directive (CID)

**DIR-AG-RE-01** — Context: `agentic-graph` already owns a Markdown-frontmatter runtime, local stdio MCP, Browser WebMCP, public-read MCP, deterministic parser/ingest/query/explain tools, and explicit readiness/evidence boundaries. The repo does not currently expose one narrow reverse-engineering product surface that packages those capabilities for artifact inspection. Intent: define that first surface in a way that stays native, local-first, bounded, and evidence-backed. Directive: specify one reviewable PRD, TAD, ADR, MVP, and GTM plan for a source-first reverse-engineering slice built from existing owners. Role: Product/Architecture author. Action: define scope, contracts, architecture, and launch sequence. Outcome: one grounded implementation plan with explicit non-goals and current verification status.

## Reference implementation — current native local surface

The following facts are grounded in the local repositories and current verification results. They are the baseline for this plan.

### Observed native capabilities

| Native source | Observed capability | Consequence for this plan |
|---|---|---|
| `agentic-graph/README.md` | Markdown frontmatter is the source-owned graph/program state. | Reverse-engineering output should persist as inspectable source artifacts, not opaque runtime state. |
| `agentic-graph/README.md` | Local stdio MCP exposes deterministic ingest/query/explain plus Source Files search/fetch and browser-oriented surfaces. | The first reverse-engineering surface should compose existing MCP/runtime owners instead of creating a separate engine. |
| `agentic-graph/docs/documents/agentic-graph-mcp-install-contract.md` | Public-read and control-plane MCP surfaces are separate, with explicit trust and approval boundaries. | The MVP must preserve clear read-only versus guarded execution boundaries. |
| `agentic-graph/docs/runtime-readiness-contract.md` | Runtime claims are evidence-bound, fail-closed, and distinct from delivered proof. | The reverse-engineering surface must separate authoring proof from deployment claims. |

### Verified engineering baseline on 2026-11-11

The broad declared repo typecheck lane is green on the current working tree:

- `npm run typecheck --workspace=@agentic-graph/canvas`
- `npm run marketplace:typecheck`
- `npm run travel-commerce:typecheck`
- `npm run travel-commerce:mcp:typecheck`
- `npm run travel-commerce:experience-discovery:typecheck`
- `npm run travel-commerce:overflow:typecheck`
- `npm run travel-commerce:settlement-executor:typecheck`
- `npm run travel-commerce:operator-gateway:typecheck`
- `npm run travel-commerce:shared-canvas:typecheck`
- `npm run payment:x402:xrpl:typecheck`

An additional stricter lane remains open:

- `npm run typecheck:agenticrag --workspace=@agentic-graph/canvas`

That stricter target is not the main repo typecheck lane. It currently fails with a large backlog concentrated in strict test typing, nullability, callback signatures, inferred `never` paths, JS/MJS contract edges, and environment/config typing. The largest concentrations are in `src/lib/config.env.ts`, chat/panel settings surfaces, and multiple strict test files. This document treats that target as a separate hardening lane, not as evidence that the declared broad typecheck lane is red.

## PRD

### Problem statement

The local stack can already ingest source files, inspect browser/runtime surfaces, and explain structured relationships, but it does not yet package those capabilities as one explicit reverse-engineering workflow. Today an operator has to know which parser, MCP tool, browser surface, and evidence artifact to combine by hand. That makes the capability real but hard to discover, hard to demo, and hard to sell as a single bounded product.

### Users and jobs

| User | Job to be done | Current workaround |
|---|---|---|
| Technical operator | Inspect an unfamiliar local codebase or workspace artifact and understand its structure fast. | Mix manual file search, ad hoc parser runs, and chat prompting. |
| Builder or maintainer | Generate an evidence-backed system map before extending or refactoring a feature. | Read files manually and assemble notes outside the runtime. |
| Reviewer or auditor | Produce a bounded analysis packet that names entry points, flows, and unknowns without overclaiming. | Create informal docs or screenshots with inconsistent provenance. |
| Product lead | Demo a credible reverse-engineering surface using only local/native capabilities. | Point to adjacent tools instead of one explicit flow. |

### Target outcome

A user can submit either a local source target or a browser target and receive one bounded analysis result containing:

- target identity and scope,
- inventory of relevant files or observed browser pages,
- deterministic structural findings,
- entry-point and flow summary,
- explicit evidence links,
- explicit unknowns and unsupported areas,
- an exportable Markdown report and graph projection.

### Input classes for `0.1.0`

- local source directory or repository slice
- local or hosted browser-readable webpage/application URL

### Non-goals for `0.1.0`

- No native binary decompilation or disassembly.
- No APK, firmware, packet-capture, or device-forensics workflow.
- No hidden cloud dependence for the core path.
- No claims of production-delivered public endpoint readiness.
- No autonomous mutation of the inspected target.

### Must / Should / Could / Won't

**Must**
- M1: Accept a bounded local source target and produce a deterministic analysis packet.
- M2: Accept a bounded browser target and produce an observation packet with source-backed evidence.
- M3: Persist outputs as Markdown and graph-friendly artifacts that remain inspectable in Git.
- M4: Distinguish observed facts, inferred structure, and unknown or unsupported areas.
- M5: Run locally with explicit offline or mock-capable paths for the core source-analysis lane.
- M6: Preserve fail-closed trust boundaries between read-only inspection and guarded actions.

**Should**
- S1: Reuse Source Files, parser, ingest/query/explain, and Browser WebMCP owners instead of duplicate analyzers.
- S2: Offer one concise explanation of why each major finding matters.
- S3: Support export into a reusable document skeleton for handoff or follow-on planning.

**Could**
- C1: Add a named preset for common targets such as local repo audit, browser workflow audit, or import-surface audit.
- C2: Emit a compact canvas/storyboard projection from the same analysis result.

**Won't**
- W1: Bundle native binary tooling into the first slice.
- W2: Collapse public-read MCP, local stdio, and guarded control-plane surfaces into one unstated trust model.
- W3: Treat the strict `agenticrag` test backlog as a release blocker for the initial reverse-engineering MVP.

### Acceptance criteria (VCCs)

| ID | Criterion | Named check | Evidence needed to claim satisfied |
|---|---|---|---|
| AC-01 / VCC-RE-01 | A local source target can be analyzed into a report with inventory, entry points, and evidence references. | `reverse-engineering-local-source-check` | Local run artifact showing target scope, findings, and evidence links. |
| AC-02 / VCC-RE-02 | A browser target can be inspected into a bounded observation report without mutating the target. | `reverse-engineering-browser-observation-check` | Browser-backed report with page observations, screenshots or DOM evidence, and explicit scope. |
| AC-03 / VCC-RE-03 | Unknowns and unsupported target classes are surfaced explicitly instead of guessed through. | `reverse-engineering-fail-closed-check` | Result artifact showing unsupported inputs and declared unknowns. |
| AC-04 / VCC-RE-04 | Outputs persist as source-owned Markdown plus graph/projectable metadata. | `reverse-engineering-artifact-persistence-check` | Saved report and projection artifact in the repository. |
| AC-05 / VCC-RE-05 | Core source-analysis flow runs without paid provider dependence. | `reverse-engineering-zero-paid-core-check` | Local proof showing zero paid calls for the deterministic source lane. |

### Success metrics and TTV

| Metric | Initial target | Status |
|---|---|---|
| Time to first useful structural map for a bounded local target | <= 5 minutes | Hypothesis only |
| Time to first browser observation packet | <= 3 minutes | Hypothesis only |
| Evidence completeness for major findings | 100% of highlighted findings link to source evidence | Planned |
| Zero-paid core analysis rate | 100% for local deterministic source lane | Planned |

## TAD

### System shape

The MVP is a local-first orchestration layer built from existing `agentic-graph` owners. It accepts a target, routes it to the correct bounded acquisition path, collects deterministic analysis and observations, then materializes one source-owned report plus graph projection. It does not invent a new analysis engine where the repo already has one.

### Core components

| Component | Responsibility | Notes |
|---|---|---|
| Target intake | Validate target class, scope, and bounds. | Reject unsupported or ambiguous inputs early. |
| Source acquisition adapter | Read local source artifacts through existing Source Files and parser/ingest paths. | Zero-paid core lane. |
| Browser observation adapter | Inspect webpage/application targets through Browser WebMCP or browser-local inspection owners. | Read/observe only in MVP. |
| Finding synthesizer | Convert raw inventory and observations into structured findings, entry points, and unknowns. | Must preserve exact evidence joins. |
| Artifact packager | Emit Markdown report, graph metadata, and optional canvas/storyboard projection. | Markdown remains the authored output. |
| Verification recorder | Attach check names, run mode, and claim boundaries. | Required to keep local and delivered claims separate. |

### MVP data model

| Entity | Required fields |
|---|---|
| `analysis_target` | `id`, `kind`, `scope`, `source`, `bounded_inputs`, `unsupported_flags` |
| `inventory_item` | `path_or_url`, `kind`, `relevance_reason`, `owner`, `evidence_ref` |
| `finding` | `id`, `title`, `kind`, `statement`, `evidence_refs`, `confidence`, `unknowns` |
| `flow_summary` | `entry_points`, `data_paths`, `external_boundaries`, `notes` |
| `analysis_report` | `target_id`, `summary`, `findings`, `evidence_register`, `checks`, `generated_at` |

### Five required flows

**1) User journey flow**

```mermaid
flowchart LR
  submit[Submit bounded target] --> classify[Classify target kind]
  classify --> inspect[Run source or browser inspection]
  inspect --> review[Review findings and evidence]
  review --> export[Export report and projection]
```

**2) Workflow flow**

```mermaid
flowchart TD
  intake[Validate target and bounds] --> route[Route to source or browser adapter]
  route --> collect[Collect inventory and observations]
  collect --> synthesize[Synthesize findings and unknowns]
  synthesize --> package[Package Markdown report and graph output]
```

**3) Data flow**

```mermaid
flowchart LR
  target[Analysis target] --> adapter[Bounded adapter]
  adapter --> evidence[Evidence register]
  evidence --> findings[Structured findings]
  findings --> report[Markdown report]
  findings --> graph[Graph or storyboard projection]
```

**4) Harness and fallback flow**

```mermaid
flowchart TD
  start[Start analysis] --> supported{Supported target?}
  supported -->|yes| run[Run deterministic or browser observation path]
  supported -->|no| fail[Emit unsupported result]
  run --> complete[Persist report with checks]
  fail --> complete
```

**5) Topology flow**

```mermaid
flowchart LR
  operator[Operator] --> surface[Reverse-engineering surface]
  surface --> source[Source Files and parser owners]
  surface --> browser[Browser observation owners]
  source --> artifacts[Markdown and graph artifacts]
  browser --> artifacts
```

### Boundaries and quality

- Default to local deterministic source analysis first.
- Treat browser inspection as bounded observation, not silent control or mutation.
- Emit unsupported classifications explicitly.
- Keep exact evidence references for every highlighted finding.
- Maintain separate local proof and delivered proof claims.
- Reuse existing native owners before adding new runtime layers.

## ADR

### ADR-01 — Choose a source-first reverse-engineering surface before any binary-first expansion

**Status:** Proposed

**Decision**

Build the first reverse-engineering surface around local source artifacts and browser-observable application targets, using existing `agentic-graph` parsing, Source Files, MCP, and evidence contracts. Defer native binary, APK, firmware, and packet-level analysis.

**Alternatives considered**

| Alternative | Why not now |
|---|---|
| Native binary first | Largest capability gap, but highest implementation cost and weakest native grounding in current repos. |
| Browser-only first | Useful, but too narrow and would underuse the repo's strongest deterministic source-analysis owners. |
| One large mixed-surface release | Blurs trust boundaries, increases scope, and makes proof discipline harder. |

**Why this decision wins**

- It is the shortest path from existing capabilities to a coherent product surface.
- It stays inside the current evidence and fail-closed discipline.
- It gives a real buyer-facing workflow without inventing non-native providers.
- It keeps future binary or device lanes additive instead of entangled.

**Consequences**

- The first MVP can be demonstrated honestly and locally.
- Marketing and docs must not imply full-spectrum reverse engineering.
- Future expansion should add new target classes behind explicit adapters and separate VCCs.

**Recovery / revisit trigger**

Revisit this ADR only after:

- the source-first MVP has passed its VCCs,
- the strict `agenticrag` hardening lane has been triaged to a managed backlog,
- and there is explicit product demand for a new target class.

## MVP

### Smallest validated slice

The smallest validated slice is a local-first analysis workflow with two target classes:

1. bounded local source target
2. bounded browser target

The output is one persisted Markdown report with evidence register and one optional graph/storyboard projection. No delivery claim is attached until separate evidence exists.

### MVP scope

| Slice | Included | Excluded |
|---|---|---|
| Local source analysis | inventory, deterministic structure, entry points, evidence register | binary artifacts, mobile device packages, live mutation |
| Browser target observation | page observation, bounded workflow notes, evidence capture | hidden auth automation, control-plane mutation, broad crawling |
| Output | Markdown report and graph projection | polished public SaaS experience |

### Current baseline risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Strict `agenticrag` typecheck backlog remains large | slows strict hardening and test conformance work | keep as separate hardening lane; do not conflate with broad repo typecheck |
| Scope drift toward unsupported target classes | creates overclaim and unstable contracts | freeze MVP to two target classes only |
| Evidence loss between analysis and export | weakens trust in findings | require source-bound evidence register in every artifact |
| Browser observation sprawl | can become hidden automation work | enforce bounded, read-focused browser contract |

### Evidence posture

- Broad declared repo typecheck lane: green on 2026-11-11.
- Strict extra lane: failing backlog, explicitly separated.
- Delivered public reverse-engineering endpoint: unclaimed.

## GTM

### First-dollar path

The first viable GTM path is not a mass-market reverse-engineering suite. It is a narrow operator and builder workflow for:

- internal repo audits,
- implementation handoff packs,
- migration or refactor discovery,
- browser workflow inspection for local product teams.

### Buyer pain and positioning

| Buyer | Pain | Positioning |
|---|---|---|
| Solo builder or small team | Needs fast understanding of an unfamiliar code or browser surface without standing up heavy infra. | Local-first, evidence-backed reverse-engineering packet. |
| Maintainer | Needs reusable system maps before modification work. | Deterministic findings plus report artifacts that stay in Git. |
| Product/engineering lead | Needs a demoable, bounded understanding surface instead of ad hoc code tours. | One narrow reverse-engineering surface built from native runtime owners. |

### Packaging hypothesis

- Free/local core workflow for bounded source analysis.
- Optional higher-touch packaged deliverables as exported reports or guided audits.
- Future paid extensions only after a clear demand signal and explicit cost proof.

### Launch sequence

1. Land the source-first MVP as a native `agentic-graph` surface.
2. Prove the local source-analysis VCCs with zero-paid deterministic runs.
3. Add bounded browser observation proof.
4. Publish one internal demo artifact and one operator-facing walkthrough.
5. Decide whether stricter hardening or a new target class is the next increment.

## Grounding

### Local sources used

- [Graph repository guide](../../README.md)
- [Graph MCP install contract](./agentic-graph-mcp-install-contract.md)
- [Graph runtime readiness contract](../runtime-readiness-contract.md)
- Shop Locator `PRD-TAD-ADR-SHOP-LOCATOR-001@0.1.0` in `joohwee:drafts/prd-tad-adr-mvp-gtm/prd-tad-adr-mvp-gtm-shop-locator.md` (provisional reference).

### Verification snapshot used

- broad repo typecheck rerun completed on `2026-11-11`
- strict `typecheck:agenticrag` backlog summary captured on `2026-11-11`

### Reference and Skills disposition

Long-horizon and population-simulation guidance stays within Graph's existing agent, research, and simulation owners.
Shared-skill disposition: no-change: this lane changes local Graph documentation and harness assertions; portable Skills sources and their consumers are unchanged.
