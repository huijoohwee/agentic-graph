---
title: "Agent-Ready Source Contract Companion"
id: "md:agentic-graph-agent-ready-prd-tad.companion"
doc_type: "PRD-TAD-ADR-MVP-GTM"
version: "1.28.2"
date: "2026-09-16"
lang: "en-US"
owner: "docs.contract.evidence"
local_rung: "spec-complete"
delivered_rung: "undocumented"
lane: "authoring"
universal_scope: false
doc_path: "docs/documents/agentic-graph-agent-ready-prd-tad-adr-mvp-gtm.companion.md"
guideline_version: "1.7.0"
reference_implementation_label: "reference implementation"
parent: "docs/documents/agentic-graph-agent-ready-prd-tad-adr-mvp-gtm.md"
parent_version: "1.28.2"
frontmatter_contract: "required"
continuity_id: "PLAN-AGENTIC-GRAPH-AGENT-READY-PRD-TAD-ADR-MVP-GTM"
worktree_id: "device-cba000d3779d--planning-v27"
agent_id: "codex-01a0940a"
guideline_revision: "2.7.0"
guideline_source: "https://github.com/huijoohwee/huijoohwee.github.io/blob/e8d2a10a8d3e5735c43edf350a22523df05fdf91/guidelines/prd-tad-adr-mvp-gtm-guidelines.md"
reviewed_source_revision: "7fb85741121d8c2886027e4a630d013ba91c1027"
previous_document_version: "1.28.0"
prd_revision: "1.29.6"
tad_revision: "1.29.6"
adr_revision: "1.29.6"
mvp_revision: "1.29.6"
gtm_revision: "1.29.6"
---

# Agent-Ready Source Contract Companion

The current five-role join is [`PLAN-AGENTIC-GRAPH-AGENT-READY-PRD-TAD-ADR-MVP-GTM@1.29.6`](agentic-graph-agent-ready-prd-tad-adr-mvp-gtm.md). The dated observations below retain their recorded revisions.

## Reference implementation: source owners and non-projection rules

This companion records the detailed ownership constraints behind
[the parent contract](agentic-graph-agent-ready-prd-tad-adr-mvp-gtm.md). It does not own
endpoint invocation.

### Readiness declaration

| Scope | Local rung | Delivered rung | Basis |
|---|---|---|---|
| Source ownership and invariants | `spec-complete` | `undocumented` | VCCs are stated; no recorded Evidence Reference is attached. |

### Canonical owners

| Concern | Canonical source owner | Required invariant |
|---|---|---|
| Shared MCP tool definitions | `canvas/src/features/agent-ready/agentic-graph-agent-ready-tool-contract.mjs` | One typed definition source supports the Pages subset and app registry. |
| Browser WebMCP registration | `canvas/src/features/agent-ready/webMcpRuntime.ts` | Exactly 50 tools: 31 read-only, 19 guarded controls. |
| Browser startup | `canvas/src/main.tsx` | Registration occurs through the canonical runtime owner. |
| Pages HTTP MCP | `cloudflare/pages/agentic-graph-agent-ready.mjs` | Exactly 7 read-only tools; no guarded control. |
| Agent-ready resources/prompts | Agent-ready prompt/resource contracts consumed by the adapters | Resource or prompt discovery does not enlarge the tool count. |
| Local stdio MCP | `mcp/server.js`, `mcp/local-tool-contract.js` | Broader, configuration-gated, and fail-closed. |
| Structured response extraction | `canvas/src/features/chat/chatResponseStructuredContent.ts` | Literal structured content is validated before workspace use. |
| Chat validation and submit | Existing `canvas/src/features/chat/` coordinator and validation owners | One submit/validation path. |
| Workspace persistence | Existing Editor Workspace owners | A validated document is the canonical editable artifact. |
| Canvas projection | Existing parser and canvas apply owners | One structured-document-to-graph path. |
| Remote Worker registry | `cloudflare/workers/agentic-graph-mcp/tool-registry.mjs` | Separate 10-tool source registry; not part of Pages or app WebMCP. |
| Remote Worker transport | `cloudflare/workers/agentic-graph-mcp/index.ts` | Separate delivery, bearer authorization, and preserved MCP session id. |

### Pages capability catalog

The Pages tool registry contains exactly:

1. `search`
2. `fetch`
3. `list_source_files`
4. `read_source_file`
5. `read_shared_document`
6. `inspect_shared_document_structure`
7. `inspect_agent_surface`

All seven are read-only and require zero model calls.

### Browser capability boundary

The app WebMCP registry contains exactly 50 tools. Annotation classification is
part of the contract:

| Class | Count | Boundary |
|---|---:|---|
| Read-only | 31 | Inspection or context retrieval; zero implicit model calls. |
| Guarded control | 19 | Browser-local runtime owner and approval determine availability. |
| Total | 50 | No duplicate name. |

The browser total must not replace the Pages count in discovery metadata,
onboarding, tests, or status narratives.

### Source-to-canvas invariant

```mermaid
flowchart LR
    A["Source read or model response"] --> B["Typed/AGENTIC_OS structure validation"]
    B --> C["Editor Workspace canonical document"]
    C --> D["Canonical parser"]
    D --> E["Canvas graph apply"]
```

Required properties:

- A read result is not silently treated as a control response.
- Invalid structured content stops before workspace mutation.
- Workspace persistence precedes canvas projection.
- Parser and apply failures remain visible and preserve the last valid document.
- No MCP-specific second workspace, parser, grouping alias, or graph store is
  introduced.

### Forbidden projections

The following statements are false unless a later Evidence Reference proves the
specific surface:

- Source files establish public reachability.
- The seven-tool Pages surface exposes browser-local guarded controls.
- The 50-tool browser registry is the local stdio or remote Worker registry.
- The broader local stdio catalog is executable without its configuration.
- The 10-tool Worker source registry establishes a delivered Worker.
- A session id replaces Worker bearer authorization.
- A tool-list result proves an execution harness, approval, or downstream
  credential is available.
- A runtime companion or release note overrides the parent counts and rungs.

### Trust, token, and failure matrix

| Surface | Trust | Token contract | Failure rule |
|---|---|---|---|
| Pages HTTP | Read-only | Discovery and reads cost 0 model tokens. | Unknown or invalid reads return typed errors. |
| App WebMCP read | Browser-local read | 0 model tokens unless a separately guarded owner is invoked. | Missing owner returns unavailable. |
| App WebMCP control | Guarded browser-local action | Owner-declared; never implicit. | Missing approval returns denied with no side effect. |
| Local stdio | Local process/configuration boundary | Tool-owner dependent. | Missing config fails closed. |
| Remote Worker | Bearer-authenticated session boundary | Reads are 0; execution is harness-dependent. | Missing auth/session/approval fails closed. |

The sole endpoint Invocation Register and detailed remote client sequence are in
[the install contract](agentic-graph-mcp-install-contract.md).

### Planned VCC register

| ID | End state | Stated check | Constraint | Evidence Reference |
|---|---|---|---|---|
| `VCC-AR-C-01` | Pages exposes the seven exact names above. | Run the focused Pages parity test and surface name/annotation output. | Read-only only. | None recorded |
| `VCC-AR-C-02` | Browser exposes 50 unique tools split 31/19. | Run the focused WebMCP runtime test and surface counts. | No duplicate; no Pages mutation. | None recorded |
| `VCC-AR-C-03` | Valid content uses one workspace/parser/canvas path. | Run the focused structured-content and canvas-apply tests and surface ownership assertions. | No second persistence or parser path. | None recorded |
| `VCC-AR-C-04` | Negative paths cause no unintended mutation or spend. | Run invalid-input, unavailable-owner, and denied-control tests and surface unchanged-state assertions. | Stop on first unexpected side effect. | None recorded |

These checks remain planned hosts. With no named invocation plus recorded result
and lane attached, local readiness is `spec-complete` and delivered readiness is
`undocumented`.

### Companion boundaries

| Document | Role |
|---|---|
| Parent PRD/TAD | Product requirements, five flows, topology, and rungs. |
| This companion | File owners, exact counts, and non-projection rules. |
| Runtime companion | Legacy implementation detail; non-normative for counts and readiness. |
| MCP service PRD/TAD | Cross-surface service architecture. |
| MCP install contract | Authoritative Invocation Register and client auth/session steps. |

No mirror, publication, secret change, or production verification is authorized
by this companion. Rollback is a source revert followed by frontmatter, link,
and count validation.

## Planning continuity — reference implementation

This size/ownership companion consumes `PLAN-AGENTIC-GRAPH-AGENT-READY-PRD-TAD-ADR-MVP-GTM@1.28.2` with [the five-role owner](agentic-graph-agent-ready-prd-tad-adr-mvp-gtm.md#planning-revision--reference-implementation). Requirements, architecture and decisions remain in their linked owners; MVP and GTM consume them. Historical source checks retain their recorded revision, environment and coverage; this documentation revision renews no readiness, experience rating or paid-demand evidence.
