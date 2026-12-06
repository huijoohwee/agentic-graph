---
title: "Local 3D Authoring MCP Integration — Refined Option B"
doc_type: "PRD-TAD-ADR-MVP-GTM"
version: "0.1.0"
revision: "0.1.0"
date: "2026-12-05"
lang: "en-US"
frontmatter_contract: "required"
owner: "agentic-graph"
continuity_id: "BLENDER-MCP-INTEGRATION-001"
prd_revision: "0.1.0"
tad_revision: "0.1.0"
adr_revision: "0.1.0"
mvp_revision: "0.1.0"
gtm_revision: "0.1.0"
local_rung: "undocumented"
delivered_rung: "undocumented"
lane: "authoring"
universal_scope: false
worktree_id: "canonical-read-only-planning"
agent_id: "swarm-verifier"
guideline_revision: "3.5.1"
guideline_source: "agentic-gateway@a29ea2a74db47f6581f45dc06b299f8eade27f83:guideline/prd-tad-adr-mvp-gtm"
---

# Local 3D Authoring MCP Integration — Refined Option B

> **Canonical target path (when Stage 2 authoring lane opens)**: `agentic-graph/docs/documents/prd-tad-adr-mvp-gtm-blender-mcp.md` (`BLENDER-MCP-INTEGRATION-001@0.1.0`). Downstream repositories (`agentic-gateway`, `agentic-os`) reference this `continuity_id@revision` without duplicating editable copies.
> **Neutrality & Reference Implementation Scope**: Core capability names remain vendor-neutral (`local 3D authoring MCP server`, `portable capability resolver`, `product execution host`, `host-paired relay`, `downstream 3D/XR viewer`). Named products (`Blender`, `Blender Lab`, `blender-mcp`, `Three.js`, `Cloudflare`, `GameXR`, `Node.js`) appear strictly under explicitly labeled **Reference implementation** blocks.

---

## PRD — Local 3D Authoring MCP Integration

### Problem Statement
- **Evidenced pain (grounded in inspected fleet code)**:
  1. The product execution host's external MCP client (`agentic-graph/mcp/external-tool-*`) is hard-locked to `slides`/`spreadsheet` HTTPS-receipt writes with a `30s` timeout cap and tears down sessions per call; it cannot run read-only inspection, long-running renders (`120s`–`3600s`), or serialized main-thread 3D calls.
  2. Binary MCP `Image` responses (`~1 MiB` base64 PNG) and local temp-directory renders/3D exports cannot be ingested: the portable resolver's hosted connector caps responses at `480 KiB`, the local dev bridge caps requests at `300 KiB`, and media schemas omit `3d` / glTF / `.blend` asset kinds.
  3. Upstream local 3D authoring MCP servers execute arbitrary local Python with OS-user privileges, weak/bypassable sandboxing, zero server-side confirmation, and at least one disk-writing tool misannotated as `readOnlyHint=true` — while their optional HTTP mode disables DNS rebinding protection and enables wildcard CORS (`*`).
  4. 3D scene hierarchies, modifiers, materials, and tool-run provenance cannot be projected into the graph document without losing edge metadata (`type`, handles, `properties`) or fabricating text line/column spans.
- **Unvalidated hypothesis**: Projecting live 3D scene hierarchies, viewport screenshots, and budget-checked `.glb` previews into a Git-versioned Markdown/Graph workspace reduces multi-tool context switching during local 3D authoring and review.

### Personas & User Journey Stage
- **Local 3D Technical Artist / Author**: Authoring & Inspection — inspects 3D scenes, runs offline API/manual lookups, exports bounded `.glb` previews, and explicitly approves Python mutations.
- **AI-Assisted Scene Reviewer**: Review & Provenance — views projected scene graphs, viewport PNGs, and `.glb` previews in a browser canvas via an authenticated paired host relay without exposing local RCE ports.
- **Downstream XR Asset Consumer** *(Reference implementation: `GameXR` browser runtime)*: Asset Handoff — receives preflight-validated `.glb` bundles within strict mesh/texture budgets.

### User Stories
1. **As a** Local 3D Author, **I want** offline capability discovery, risk-tiered tool classification, and `stdio`-only local dispatch, **so that** read-only inspection and documentation lookups work at `$0` cost without exposing an unauthenticated HTTP RCE surface.
2. **As a** Local 3D Author, **I want** every disk-writing or arbitrary-code tool call to fail closed unless backed by a single-use, content-digest-bound approval, **so that** neither an agent nor a misleading upstream tool hint can mutate scenes or run arbitrary code silently.
3. **As an** AI-Assisted Scene Reviewer, **I want** viewport screenshots, bounded `.glb` exports, and 3D scene snapshots projected with deterministic provenance into the graph canvas, **so that** I can inspect 3D state and hand off budget-compliant assets downstream.

### Acceptance Criteria & VCC Translations
- **AC-GW-01 / VCC-GW-01 (Zero-Dep Portable Contract)**: *Verify* the portable 3D MCP contract module imports zero Node built-ins (`node:*`) and adds zero runtime `dependencies` *by* running a static import scan and `npm test` in `agentic-gateway` *with* zero network egress and exit code `0`.
- **AC-GW-02 / VCC-GW-02 (Offline Profile & Pin Integrity)**: *Verify* offline capability discovery exposes `creative/blender-mcp` across routes `docs-offline`, `stdio-cli`, and `live-addon` with valid SHA-256 `schemaDigest` and Git blob SHA-1 `revision` *by* running `agentic-gateway/test/provider-connectors.test.mjs` *with* `validateManifest` passing and `records.length === 5`.
- **AC-GW-03 / VCC-GW-03 (26-Tool Tier Policy & Hint Override)**: *Verify* all 26 upstream tools classify into Tiers 0–3, `render_viewport_to_path` overrides upstream `readOnlyHint=true` to `writesDisk: true` / `readOnly: false`, and `--transport http` is rejected with `BLENDER_HTTP_TRANSPORT_FORBIDDEN` *by* running `agentic-gateway/test/blender-mcp.test.mjs` *with* zero live 3D processes.
- **AC-GW-04 / VCC-GW-04 (Content-Bound HITL Grant Verification)**: *Verify* frozen `gateway/blender-mcp-effect/v1` objects bind `codeSha256` and `argumentsSha256` and fail closed on missing approval, tampered code, expired grant, non-zero cost, or reused effect *by* running adversarial fixtures in `agentic-gateway/test/blender-mcp.test.mjs` *with* zero bypasses.
- **AC-GW-05 / VCC-GW-05 (Bounded GLB Template & Snapshot Projection)**: *Verify* the GLB export template enforces downstream ceilings (`<= 15 MiB` / `15,728,640 B`, `<= 250,000` triangles, `<= 1,500` nodes, basename-only output) and snapshot projection normalizes upstream errors deterministically *by* running `agentic-gateway/test/blender-mcp.test.mjs` *with* synthetic fixtures and `< 600` lines/file.
- **AC-GR-01 / VCC-GR-01 (`stdio` Host & HTTP Refusal)**: *Verify* the product host connects via `stdio` with MCP 1.x `initialize` + `tools/list` negotiation and refuses `http`/`sse` profiles with `BLENDER_HTTP_TRANSPORT_FORBIDDEN` *by* running mock stdio contract tests in `agentic-graph/mcp/__tests__/` *with* zero network egress.
- **AC-GR-02 / VCC-GR-02 (Tiered HMAC Gate & Sandbox Preflight)**: *Verify* Tier 2 (`blender-render` / `blender-scene-mutate`) and Tier 3 (`blender-code-exec`) calls fail closed without an unconsumed, `effect`-digest-bound HMAC token mapped into `verifyBlenderHostGrant`, plus sandbox preflight *by* running negative replay/tamper/missing-token tests *with* `0` upstream dispatches on denied calls.
- **AC-GR-03 / VCC-GR-03 (Tiered Timeouts, Single-Flight Queue & Breaker)**: *Verify* per-instance FIFO single-flight queuing serializes concurrent calls (`maxQueueDepth = 8`, overflow `BLENDER_INSTANCE_BUSY`), enforces tiered timeouts (`10s`/`30s`/`120s`/`360s+`), and trips `OPEN_DESYNC` on `BLENDER_TIMEOUT_DESYNC` or `3` `BLENDER_UNREACHABLE` failures *by* running deterministic mock-delay concurrency tests.
- **AC-GR-04 / VCC-GR-04 (Binary PNG & Realpath-Allowlisted Staging)**: *Verify* `>= 2 MiB` PNG `Image` blocks and realpath-checked temp renders / `.glb` exports stage cleanly under `contracts/media-artifact.schema.js` (`kind: "3d" | "image"`) while symlinks and traversals are rejected *by* running stager and schema tests *with* SHA-256 readback checks.
- **AC-GR-05 / VCC-GR-05 (Scene-Graph Ontology, Provenance & Edge Fidelity)**: *Verify* read-only inspection snapshots project deterministically into `Blender*` graph entities carrying `evidence:kind: "mcp-snapshot"` and round-trip through document serialization without dropping edge `type`, handles, or `properties` *by* running `mcp/__tests__/agent-graph-blender-*.test.mjs` and `contracts/__tests__/agentic-os-document.schema.test.mjs` *with* byte-stable round-trip on existing 3-field fixtures.
- **AC-GR-06 / VCC-GR-06 (Paired Relay, GLB Preview & Browser Preflight)**: *Verify* `/__agentic_graph_blender_mcp/*` respects `8 MiB` relay limits (staging `7.5 MiB < size <= 15 MiB` GLBs to durable handle), renders `.glb` in the 3D canvas viewer, and passes `.agentic-os-flight.json` v3 browser smoke *by* running relay contract tests + bounded flight check *with* `$0` spend.

### Success Metrics
| Metric | Baseline | Target | Timeline |
|---|---|---|---|
| Readiness rung (local / delivered) | `undocumented` / `undocumented` | `dev-proven` (P0–P1), `runtime-ready` (P2–P3) / `undocumented` | P0–P3 |
| Time-to-value (TTV steps) | unmeasured (manual CLI + file copy) | `<= 4` operator steps (discover -> inspect -> approve -> preview) | Unvalidated until pilot |
| Time-to-value (TTV elapsed) | unmeasured | `<= 5 min` (offline mock) / live pilot TBD | Unvalidated until pilot |
| Token cost / month (contract + read paths) | `0` | `0` tokens for discovery, docs, inspect, GLB export template | Continuous |
| Monthly TCO (local & paired relay) | `$0` | `$0` (FOSS local + free-tier paired relay rehearsal) | Continuous |
| ROI Score / Monetization | unvalidated | Deferred (`$0` local-first FOSS engineering increment) | Revisit post-pilot |

### Agent Experience Assessment
- **Status**: **Unassessed** for `BLENDER-MCP-INTEGRATION-001@0.1.0` across all four rubric criteria (Core Requirements & Functionality, Innovation & Theme Alignment, Technical Execution & Integration, Usefulness & Agentic Experience). No user-study or timed pilot evidence is attached yet; the owner must record one timed local pilot before assigning ratings.

### MoSCoW Priority, Min-Viable Scope & Out of Scope
- **Must (P0–P1)**: Portable 26-tool policy/effect/GLB-template/snapshot contract in `agentic-gateway`; `stdio`-only host, tiered HMAC HITL gate, single-flight queue/breaker, `>= 2 MiB` PNG + realpath-allowlisted artifact stager, `3d` media schema, scene-graph snapshot ingestor, non-text provenance, and edge-fidelity fix in `agentic-graph`.
- **Should (P2)**: Paired host relay route (`/__agentic_graph_blender_mcp/*`), vetted `blender.export_glb` runner -> 3D canvas preview + downstream XR preflight manifest, `.agentic-os-flight.json` v3 browser smoke.
- **Could (P3)**: Poll-based `is_dirty`/digest drift detection, pre-mutation undo checkpointing, canvas status/screenshot/approval UI, read-only WebMCP hooks, optional `/blender.*` invocation dictionary tokens in `agentic-os`.
- **Won't (this increment / Out of Scope)**: Exposing `blender-mcp --transport http`; raw TCP `:9876` socket client in `agentic-gateway` or `agentic-graph`; native `.blend`/USD/FBX/Alembic parsers; autonomous unapproved Python RCE; building a kernel/container sandbox inside `agentic-graph`; bundling GPL-3.0 code inside MIT repos; opening Mirror/Delivery deploy boundaries.
- **Min-Viable Scope**: Stage 1 (`agentic-gateway` P0) + Stage 2 (`agentic-graph` P0–P1) proving offline discovery, fail-closed RCE approval, mock-stdio single-flight dispatch, binary staging, and scene-graph projection at `$0` spend.
- **Dependencies**: Stage 1 (`agentic-gateway`) commit SHA -> Stage 2 (`agentic-graph`) pin -> Stage 3 (`agentic-os`) fleet/reuse pin; external live pilot requires user-installed 3D host *(Reference implementation: Blender `>= 5.1.0`, add-on `v1.0.0`, `blender-mcp v1.0.2`)*.
- **Ecosystem & Reuse Outcome**: Consolidates 26-tool policy, error normalization, and GLB export ceilings into one portable owner (`agentic-gateway`) consumed by `agentic-graph`, preventing duplicate client registries; integration-time and support-cost deltas stay unmeasured until after Stage 2 pilot.
- **Open Questions**: (1) Should Stage 3 register `/blender.*` tokens in `agentic-os` dictionaries immediately after P2 or only after timed pilot validation? (2) Will a second independent repo outside `agentic-graph` require native `stdio` hosting (revisit trigger for ADR-001)?

---

## TAD — Technical Architecture & Execution Contracts

### Overview
**From local 3D authoring tool request to verified graph/3D preview**: `agentic-gateway` (pure portable policy/effect/template/projection) -> `agentic-graph` (`stdio` host + HMAC HITL gate + single-flight queue + realpath stager + paired relay) -> Graph Canvas 3D preview & downstream XR handoff; `agentic-os` governs pins and lifecycle.

### Journey -> System Mapping (5 Canonical Flows)
| Journey Stage | Workflow | Data Flow | Orchestration / Harness Flow | Topology Node(s) | Owner |
|---|---|---|---|---|---|
| Discover & Plan | Offline profile lookup + 26-tool tier classification | Static manifest -> frozen `effect` + SHA-256 digests | N/A: pure deterministic JS (0 retries, 0 loops) | Portable Resolver | `agentic-gateway` |
| Approve & Dispatch | Sandbox preflight -> HMAC single-use grant -> `stdio` dispatch | JSON-RPC over `stdio` (`initialize`/`tools/list`/`tools/call`) | Single-flight FIFO queue (`maxQueueDepth = 8`), `maxRetries = 2` (Tier 0–1 only), breaker `OPEN_DESYNC` | Local Execution Host | `agentic-graph` |
| Stage & Project | Realpath-allowlisted copy + PNG/GLB validation + graph ingest | `Image` PNG (`>= 2 MiB`) / temp `.glb` -> workspace/R2 + `GraphData` | Bounded poll loop (`maxPollIterations = 12`) for drift/deferred checks | Artifact Stager + Graph Ingestor | `agentic-graph` |
| Preview & Handoff | Paired relay fetch -> 3D viewer hydration + XR preflight | Chunked relay (`<= 7.5 MiB` inline; `<= 15 MiB` durable URI) | N/A: request/response relay + flight smoke | Paired Relay + Browser Canvas | `agentic-graph` |
| Fleet Governance | Pin exact Stage 1/2 SHAs + optional dictionary digest | `fleet-ownership.json` + `owner-reuse.json` | N/A: static conformance checks | Fleet Registry | `agentic-os` |

### Topology *(Reference Implementation: Local Workstation + Paired Relay)*
**Version**: `1` — `2026-12-05` | **Boundaries**: Local Workstation Trust Zone (OS-user privileges) <-> Authenticated Paired Relay (`GRAPH_HOST_RELAY_PATH`) <-> Browser Sandbox (zero direct access to local ports).

| Node | Role | Type | Lane | Connects to | Connection type | Data residency |
|---|---|---|---|---|---|---|
| `gw_contract` | Portable Contract | Zero-dep ESM Library | Authoring | `graph_host`, `browser_canvas` | In-process import | Local / Browser |
| `graph_host` | Execution Host | Node MCP Host + Stager | Authoring | `blender_mcp_stdio`, `paired_relay` | `stdio` JSON-RPC / WSS | Local workstation |
| `blender_mcp_stdio` | 3D MCP Server *(Ref. Impl.)* | Python subprocess (`GPL-3.0-or-later`) | External | `blender_proc` | Loopback TCP `127.0.0.1:9876` (`\0` JSON) | Local workstation |
| `blender_proc` | 3D Authoring App *(Ref. Impl.)* | Blender `>= 5.1.0` (`GPL-3.0-or-later`) | External | Local tempdir / workspace | Local disk | Local workstation |
| `paired_relay` | Authenticated Relay *(Ref. Impl.)* | Cloudflare DO (`GRAPH_HOST_RELAY_PATH`) | Authoring | `browser_canvas` | HTTPS / WSS chunked (`<= 8 MiB`) | Edge transient / R2 |
| `browser_canvas` | Viewer / Reviewer | React + Three.js `GlbAssetModel` | Authoring | `paired_relay`, `gamexr_consumer` | HTTPS / Local file | Browser |

```mermaid
flowchart TB
  subgraph local_zone["Local Workstation - OS-User Trust Boundary"]
    gw_contract["agentic-gateway/connectors/blender-mcp\nPortable Contract - Zero-dep ESM"]
    graph_host["agentic-graph/mcp Host and Stager\nExecution Host - Single-Flight + HMAC Gate"]
    blender_mcp_stdio["blender-mcp --transport stdio (Ref. Impl.)\nExternal Subprocess - GPL-3.0-or-later"]
    blender_proc["Blender >= 5.1.0 (Ref. Impl.)\nExternal Process - Main-Thread bpy"]
    gw_contract -->|"pure import"| graph_host
    graph_host -->|"stdio JSON-RPC (no HTTP)"| blender_mcp_stdio
    blender_mcp_stdio -->|"127.0.0.1:9876 TCP"| blender_proc
  end
  subgraph relay_zone["Paired Relay - Authenticated Edge Boundary"]
    paired_relay["GRAPH_HOST_RELAY_PATH (Ref. Impl.)\nPaired Relay - 16m / 8 MiB cap"]
  end
  subgraph browser_zone["Browser Sandbox - Zero Local-Port Access"]
    browser_canvas["agentic-graph Canvas and GlbAssetModel\nViewer - Offline Contract + 3D Preview"]
    gamexr_consumer["GameXR AssetManager (Ref. Impl.)\nDownstream XR Consumer - <= 15 MiB GLB"]
    browser_canvas -->|"validated GLB handoff"| gamexr_consumer
  end
  graph_host -->|"paired WSS / R2 handle"| paired_relay
  paired_relay -->|"chunked <= 7.5 MiB or URI"| browser_canvas
```

### Diagram Register
| Diagram | Class | Notation | Surface | Projects | Nodes | Edges | Clusters | Version |
|---|---|---|---|---|---|---|---|---|
| `DIAG-BLENDER-TOPO-01` | Topology | `mermaid flowchart TB` | Canvas / Markdown | yes | 7 | 6 | 3 | 1 |

### Orchestration / Harness Flow (Bounded Single-Flight Dispatcher)
- **Pipeline**: `local-3d-mcp-dispatch` | **Topology**: Sequential per-instance FIFO queue (`maxQueueDepth = 8`; overflow returns `BLENDER_INSTANCE_BUSY`) | **Max retries**: `2` on Tier 0–1 transient transport errors, **`0` auto-retries** on Tier 2–3 mutations/RCE | **Max poll iterations**: `12` with exponential backoff | **Circuit-breaker**: Opens to `OPEN_DESYNC` on `3` consecutive `BLENDER_UNREACHABLE` OR `1` `BLENDER_TIMEOUT_DESYNC` (because aborting `stdio` does not cancel running Blender Python); requires explicit operator `reset-instance` + `get_blendfile_summary_path_info` probe | **Token budget**: `0` tokens for deterministic dispatch, policy, and GLB export template.

### Reconciled Integration Contracts (100% Cross-Repo Aligned)

#### 1. `agentic-gateway` Pure Contract (`connectors/profiles.json` & `connectors/blender-mcp.mjs`)
- **Zero-dep browser+Node ESM** (imports only `sha256Text` from `../presets.mjs`; zero `node:*`, zero `child_process`, zero disk/network/credentials; exported at `./connectors/blender-mcp`).
- **`connectors/profiles.json`**: Adds `id: "creative/blender-mcp"`, `major: 1`, `owner: "agentic-gateway"`, `operation: "author"`, `mode: "local"`, `fidelity: "declared-subset"`, `locality: "device"`, `routes: ["docs-offline", "stdio-cli", "live-addon"]`, per-route `requirements` (`docs-offline`: `["blender-mcp-stdio-runtime"]`; `stdio-cli`: `["blender-mcp-stdio-runtime", "blender-5.1-plus", "blender-cli-path", "workspace-blend-allowlist"]`; `live-addon`: `["blender-mcp-stdio-runtime", "blender-5.1-plus", "blender-online-mode", "loopback-9876", "tempdir-artifact-allowlist"]`), explicit `losses` (no subprocess/disk/credentials; no OS sandbox; no per-call undo; no headless screenshots/deferred renders; no push/cancellation; scripted out-of-band 3D exports), plus Stage-1 computed `schemaDigest` (SHA-256) and `revision` (Git blob SHA-1).
- **Static 26-Tool Tier Table (`blenderMcpTools` / `classifyBlenderTool(tool)`)** *(Reference implementation: `blender-mcp v1.0.2`)*:
  - **Tier 0 (`docs-offline`, `readOnly: true`, `writesDisk: false`, `guiOnly: false`, `requiresHitlApproval: false`, `defaultTimeoutMs: 10_000`, `maxResponseBytes: 524_288`) — 3 tools**: `get_python_api_docs`, `search_api_docs`, `search_manual_docs`.
  - **Tier 1 (`readOnly: true`, `writesDisk: false`, `requiresHitlApproval: false`) — 15 tools**: 7 live inspect (`live-addon`, `30_000 ms`: `get_blendfile_summary_{datablocks,missing_files,of_linked_libraries,path_info,usage_guess}`, `get_objects_summary`, `get_object_detail_summary`); 5 CLI inspect (`stdio-cli`, `120_000 ms`: `get_blendfile_summary_*_for_cli`); 3 GUI window/screenshot (`live-addon`, `guiOnly: true`, `30_000 ms`: `get_screenshot_of_area_as_image` & `get_screenshot_of_window_as_image` with `maxResponseBytes: 2_097_152`, plus `get_screenshot_of_window_as_json` with `524_288`).
  - **Tier 2 (`readOnly: false`, `requiresHitlApproval: false`, requires `grant.writeConfirmed === true`) — 6 tools**: `render_viewport_to_path` (**explicit policy override** of upstream `readOnlyHint=true` -> `readOnly: false, writesDisk: true`, `360_000 ms`), `render_thumbnail_to_path` (`writesDisk: true`, `360_000 ms`), and 4 UI navigation tools (`guiOnly: true`, `writesDisk: false`, `30_000 ms`: `jump_to_tab_by_name`, `jump_to_tab_by_space_type`, `jump_to_view3d_object_by_name`, `jump_to_view3d_object_data_by_name`).
  - **Tier 3 (`readOnly: false`, `writesDisk: true`, `requiresHitlApproval: true`, unrestricted Python RCE) — 2 tools**: `execute_blender_code` (`live-addon`, `300_000 ms`) and `execute_blender_code_for_cli` (`stdio-cli`, `120_000 ms`).
- **Canonical Frozen Effect (`buildBlenderToolEffect`)**: Rejects `transport !== 'stdio'` (`BLENDER_HTTP_TRANSPORT_FORBIDDEN` for `'http'`), validates route/args/instanceId/blendFile/basename-only `output_path`/code `<= 65_536 B`, and returns deeply frozen:
  `{ schema: 'gateway/blender-mcp-effect/v1', provider: 'blender-mcp', transport: 'stdio', route, tool, tier, readOnly, writesDisk, guiOnly, requiresHitlApproval, scope: { instanceId, blendFile }, timeoutMs, maxResponseBytes, argumentsJson, argumentsSha256, codeSha256 }`.
- **Grant Verifier (`verifyBlenderHostGrant(effect, grant, nowMs)`) & Host HMAC Bridge**: Enforces `grant.effect === effect` (object-identity freeze), `costUsd === 0`, `offline === true`, `reservedCalls === 1`, unexpired `expiresAt`. **Reconciled Tier 2/3 composition**: `agentic-graph` feeds the exact frozen `effect` into `computeExternalToolActionDigest(effect)` and requires a single-use HMAC `approvalToken` for BOTH Tier 2 (`gateId: "blender-render" | "blender-scene-mutate"` -> maps redeemed token to `grant.writeConfirmed = true`) and Tier 3 (`gateId: "blender-code-exec"` -> maps redeemed token to `grant.hitlApproval = { approved: true, singleUse: true, approvalId, approver, codeSha256: effect.codeSha256, argumentsSha256: effect.argumentsSha256, expiresAt }`).
- **Bounded GLB Export Template (`buildBlenderGlbExportTemplate`)**: Enforces basename-only `*.glb`, `GameXR` hard ceilings (`maxBytes: 15_728_640` = `15 MiB` per `GameXR/src/storage/LocalDatabase.ts:21`, `maxTriangles: 250_000`, `maxNodes: 1500`, `maxLights: 4`, `maxAnimations: 32`, `maxImages: 16`, `maxImageBytes: 4_194_304`, `maxImageDimension: 4096`), pre-export depgraph counts, post-export byte check with delete-on-overflow, and SHA-256 receipt (`schema: 'gateway/blender-glb-export/v1'`). Caller still dispatches generated `code` through Tier 3 `buildBlenderToolEffect` + HITL approval.
- **Unified Error Taxonomy (`blenderErrorCodes` / `normalizeBlenderError`)**: Contract/policy codes (`BLENDER_UNKNOWN_TOOL`, `BLENDER_ROUTE_MISMATCH`, `BLENDER_HTTP_TRANSPORT_FORBIDDEN`, `BLENDER_INVALID_INPUT`, `BLENDER_INVALID_PATH`, `BLENDER_INVALID_CODE`, `BLENDER_SCOPE_CONFLICT`, `BLENDER_WRITE_CONFIRMATION_REQUIRED`, `BLENDER_HITL_APPROVAL_REQUIRED`, `BLENDER_APPROVAL_DIGEST_MISMATCH`, `BLENDER_GRANT_INVALID`, `BLENDER_GRANT_EXPIRED`, `BLENDER_BUDGET_EXCEEDED`, `BLENDER_INVALID_SNAPSHOT`) + runtime/host codes (`BLENDER_UNREACHABLE`, `BLENDER_ONLINE_ACCESS_DISABLED`, `BLENDER_HEADLESS_UNSUPPORTED`, `BLENDER_EXEC_ERROR`, `BLENDER_TIMEOUT_DESYNC`, `BLENDER_INSTANCE_BUSY`, `BLENDER_RESPONSE_TOO_LARGE`, `BLENDER_PROTOCOL_ERROR`).
- **Snapshot Projector (`projectBlenderSnapshot`)**: Pure projection (`schema: 'gateway/blender-snapshot/v1'`) bounding tree depth (`<= 32`) & rows (`<= 10_000`), verifying `blender_mcp` basename paths, consumed by `agentic-graph`.

#### 2. `agentic-graph` Product Host, Stager, Relay & Ontology Contracts
- **Workspace Dependency & Engine Alignment**: Stage 2 adds pinned `"agentic-gateway": "https://codeload.github.com/huijoohwee/agentic-gateway/tar.gz/<Stage-1-SHA>"` to `agentic-graph/mcp/package.json` (bumping `mcp/package.json` `engines.node` from `>=18` to `>=22.22.0` to match `agentic-gateway`), and aligns `canvas/package.json:113` to the identical SHA.
- **Generalized `mcp/external-tool-*`**: Adds `profileKind: "office-artifact" | "generic-mcp"` (preserving backward compatibility for `slides`/`spreadsheet`), `stdio`-only enforcement (`BLENDER_HTTP_TRANSPORT_FORBIDDEN` on HTTP/SSE), tiered timeout ceiling (`10s`–`360s`, opt-in `3600s` for deferred GUI renders), `@modelcontextprotocol/sdk` version negotiation (no hardcoded `2026-07-28`), reusable session pool + per-instance FIFO mutex (`maxQueueDepth = 8`), and opt-in Blender sandbox policy profile (keeping default-deny `config/agent-sandbox-policy.yaml` intact for general agents; explicitly documenting OS-user isolation boundary per `mcp/agent-sandbox-policy-runtime.js:150`).
- **Binary PNG & Allowlisted Stager (`mcp/blender-artifact-stager.js`)**: Accepts MCP `image` PNG blocks (`>= 2 MiB` decoded / `>= 3 MiB` frame, PNG magic check); stages temp files via `fs.realpath()` restricted strictly to resolved `bpy.app.tempdir/blender_mcp/` and allowlisted workspace export dirs (never setting `AGENTIC_OS_ALLOW_EXTERNAL_PATHS=1`); validates `.glb` magic (`0x46546C67`) & `<= 15_728_640 B`; extends `contracts/media-artifact.schema.js:46` (`MEDIA_ARTIFACT_KINDS`) and `canvas/src/lib/graph/types.ts:40` (`AgenticRagMediaKind`) with `"3d"` (`model/gltf-binary`, `model/gltf+json`, `application/x-blender`).
- **Paired Host Relay (`mcp/agent-graph/host-transport.mjs`)**: Extends allowlist with `GET /__agentic_graph_blender_mcp/status` and `POST /__agentic_graph_blender_mcp/{prepare,call,artifact}`. Streams artifacts `<= 7.5 MiB` inline over `8 MiB` chunked relay; stages `7.5 MiB < size <= 15 MiB` GLBs to durable workspace/R2 handle; hydrates `GlbAssetDocument` / `GlbAssetModel.tsx` and exports `GameXR`-compatible provenance sidecar.
- **Scene-Graph Ontology, Provenance & Edge Fidelity**: New `mcp/agent-graph/blender-snapshot-ingestor.mjs` projects `BlenderFile`, `BlenderScene`, `BlenderCollection`, `BlenderObject`, `BlenderModifier`, `BlenderMaterial`, `BlenderNodeTree`, `BlenderLibrary`, `BlenderToolRun`, `BlenderArtifact` + 14 structural/lineage edge types; extends `mcp/agent-graph/contract.mjs` `buildEvidence()` with `"mcp-snapshot"` and `"mcp-tool-run"` non-text anchors (`bpyPath`, `blendFileDigest`, `toolName`, `toolCallId`, `capturedAt`, `isDirty`); updates `contracts/agentic-os-document.schema.js:174-181` (`normalizeAgenticOsEdge` + serializers) to preserve optional `label`, `type`, `sourceHandle`, `targetHandle`, `properties` while remaining byte-identical on 3-field `{id,source,target}` fixtures.

#### 3. `agentic-os` Governance & Catalog Contract (Stage 3 Only — Zero Runtime Code)
- **`catalog/fleet-ownership.json` (`gateway-resolution`)**: Add one consumer `reuse` entry with `"consumer": "github.com/huijoohwee/agentic-graph"`, `"manifest": "mcp/package.json"`, `"package": "agentic-gateway"`, `"entry": "mcp/external-tool-gateway-runtime.js"`, `"specifier": "agentic-gateway/connectors/blender-mcp"` (validated by `scripts/check-fleet-reuse.mjs:98-130,249-253`).
- **`catalog/owner-reuse.json`**: Bump `pins["agentic-gateway"]` to Stage 1 SHA and register new git blob hashes via `node scripts/check-owner-reuse.mjs`.
- **`catalog/dictionaries/DICTIONARY-{COMMAND,SEMANTIC,BINDING}.md`** *(Optional P3)*: 76/512 slots free; candidate tokens `/blender.inspect`, `/blender.render`, `/blender.exec`, `/blender.export-glb`; `#blender-mcp`, `#3d-scene`; `@blender-instance`, `@blend-file`, recomputing `catalog_entry_count` & `catalog_digest` in `DICTIONARY-COMMAND.md` only. Never touch always-load docs (`AGENTS.md`, `SYSTEM-PROMPT-RUNTIME.md`).

### Ecosystem, Shared Utility Reuse & Invocation Register
- **Acyclic Build/Release Order**: Stage 1 `agentic-gateway` (portable contract) -> Stage 2 `agentic-graph` (domain host, stager, relay, ontology, viewer) -> Stage 3 `agentic-os` (fleet/reuse pins & optional dictionaries).
- **External Seam**: Blender `>= 5.1.0` & `blender-mcp` are `GPL-3.0-or-later`, invoked strictly out-of-process over `stdio` JSON-RPC (no bundling/linking in MIT repos), `$0` license/infra cost, clean exit by disabling profile.
- **Value-Moving Flow**: *Not applicable* (`$0` local-first FOSS engineering workflow; no payments, custody, or settlement; reviewer: Swarm Verifier).

| Capability / Surface | Actual Route / Entry | Dispatch Owner | Mode / Effect Boundary | Conformance / Gap |
|---|---|---|---|---|
| Offline profile discovery | `agentic-gateway/connectors/blender-mcp` | `agentic-gateway` | Read-only pure JS (`$0`, `0` tokens) | Planned Stage 1 (`VCC-GW-01..05`) |
| Local MCP execution | `agentic-graph/mcp` (`stdio` client) | `agentic-graph` | Tier 0–1 read; Tier 2–3 HMAC-gated | Planned Stage 2 P0 (`VCC-GR-01..03`) |
| Browser Canvas relay | `/__agentic_graph_blender_mcp/*` | `agentic-graph` | Authenticated paired host relay | Planned Stage 2 P2 (`VCC-GR-06`) |
| Browser WebMCP | `inspectLocalBlenderScene` (P3) | `agentic-graph` | Read-only (`openWorldHint: false`) | Deferred to P3 |
| Invocation dictionaries | `/blender.*`, `#blender-mcp`, `@blend-file` | `agentic-os` | Optional P3 catalog tokens | Deferred to Stage 3 |
| Direct `blender-mcp --transport http` | **Unsupported / Forbidden** | Refused at both layers | `BLENDER_HTTP_TRANSPORT_FORBIDDEN` | Enforced fail-closed (`VCC-GW-03`, `VCC-GR-01`) |

### Quality Attributes, Component Inventory & Deploy Boundary Register
- **Security**: `stdio`-only (blocks browser-tab wildcard-CORS RCE); static 26-tool override (`render_viewport_to_path`); single-use `sha256(code)` HMAC HITL gate; realpath-allowlisted temp staging; explicit OS-user non-sandbox disclosure.
- **Offline Behaviour & Device Reach**: Tier 0 docs & `agentic-gateway` contract validation run 100% offline; live 3D authoring requires local workstation (`Node >= 22.22.0`); mobile/browser reviewers consume screenshots & `.glb` previews via paired relay.
- **Deployment & Browser Preflight**: P2/P3 enroll bounded browser checks in `.agentic-os-flight.json` (v3: clean-source digest binding, `<= 8` checks, `10m`/child, `15m`/gate, `64 KiB` log cap, zero auto-retry on failed identity).

| Layer | Component | File / Module | Local rung | Delivered rung |
|---|---|---|---|---|
| Portable Contract | Blender MCP Policy & Projector | `agentic-gateway/connectors/blender-mcp.mjs`, `connectors/profiles.json` | `undocumented` | `undocumented` |
| Execution Host | Generalized `stdio` MCP Host & Queue | `agentic-graph/mcp/external-tool-*.js` | `undocumented` | `undocumented` |
| Artifact Staging | Realpath Temp/GLB Stager & `3d` Schema | `agentic-graph/mcp/blender-artifact-stager.js`, `contracts/media-artifact.schema.js` | `undocumented` | `undocumented` |
| Scene Graph | Snapshot Ingestor & Edge Fidelity | `agentic-graph/mcp/agent-graph/blender-snapshot-ingestor.mjs`, `contracts/agentic-os-document.schema.js` | `undocumented` | `undocumented` |
| Paired Relay / UI | Relay Route & Canvas GLB Preview | `agentic-graph/mcp/agent-graph/host-transport.mjs`, `canvas/src/lib/three/GlbAssetModel.tsx` | `undocumented` | `undocumented` |
| Fleet Governance | Ownership & Reuse Pins | `agentic-os/catalog/fleet-ownership.json`, `catalog/owner-reuse.json` | `undocumented` | `undocumented` |

| Boundary | From lane | To lane | Evidence Reference | Operator instruction | Rollback statement | State |
|---|---|---|---|---|---|---|
| Stage 1 Gateway Merge | Authoring | Mirror (`main`) | `agentic-gateway`: `npm test` (`VCC-GW-01..05`) | `none` (awaiting user lane auth) | `git revert <stage1-sha>` | `closed` |
| Stage 2 Graph Merge | Authoring | Mirror (`main`) | `agentic-graph`: `mcp`/`contracts`/`canvas` suites + flight v3 (`VCC-GR-01..06`) | `none` | `git revert <phase-sha>` | `closed` |
| Stage 3 OS Pin Merge | Authoring | Mirror (`main`) | `agentic-os`: `npm run evals && npm run fleet:reuse && npm run check` | `none` | `git revert <stage3-sha>` | `closed` |
| Hosted Delivery | Mirror | Delivery (`production`) | Not in scope for this increment | `none` | Previous deployed SHA | `closed` |

---

## ADR-001: Local 3D Authoring MCP Broker Ownership (Refined Option B)
**Status**: Proposed (`BLENDER-MCP-INTEGRATION-001@0.1.0`) | **Date**: `2026-12-05`

### Context
Integrating a local 3D authoring MCP server *(Reference implementation: Blender Lab `blender-mcp v1.0.2` + add-on `v1.0.0`, Blender `>= 5.1.0`)* requires both portable policy/discovery/projection contracts and a native `stdio` subprocess host with HMAC approvals, single-flight queuing, binary staging, and paired remote relay. Grounded fleet ownership rules assign `agentic-gateway` `"Local capability discovery and resolution. Host grants and native handlers stay with the product"` (`agentic-os/catalog/fleet-ownership.json:94-98`, `agentic-gateway/README.md:3,41-57`), while `agentic-os/guides/TECH-STACK.md:221,247,257-259` forbids introducing a fifth proxy/controller when `agentic-graph` already owns `@modelcontextprotocol/sdk` `StdioClientTransport` and the paired host relay (Graph PR 975).

### Decision
Adopt **Refined Option B**: (1) `agentic-gateway` owns pure, zero-runtime-dep, browser+Node portable contracts (`connectors/profiles.json` + `connectors/blender-mcp.mjs`) with zero `child_process`, daemon, proxy, disk I/O, or credentials; (2) `agentic-graph` owns the native `stdio` MCP host, HMAC single-use HITL approval gate, per-instance single-flight queue, realpath artifact stager, paired relay, scene-graph projection, and 3D canvas preview; (3) `agentic-os` owns fleet/reuse pins and optional P3 invocation dictionary entries.

### Alternatives Considered (Constraint Gate & Non-Compensatory Outranking)
| Option | FOSS Stack | Constraint Gate Verdict | Outranking Disposition |
|---|---|---|---|
| **Refined Option B (Chosen)** | Pure ESM + Web Crypto (`agentic-gateway`) + MIT `@modelcontextprotocol/sdk` (`agentic-graph`) | `pass` (ADLC ownership, zero-dep portability, `$0`, security, no fifth proxy) | **Selected** — maximum reuse (`resolver.mjs`, `external-tool-*`, paired relay). |
| **Option A: `agentic-gateway` `stdio` broker/daemon** | FOSS Node `child_process` + MCP SDK in `agentic-gateway` | `fail-adlc-ownership`, `fail-zero-dep-browser-portability`, `fail-no-fifth-proxy` | **Rejected** — breaks browser portability and duplicates `agentic-graph`'s MCP host. |
| **Option C: Direct browser/Worker HTTP to `--transport http`** | FOSS FastMCP Streamable HTTP (`127.0.0.1:8000`) | `fail-security-cors-rce` (`enable_dns_rebinding_protection=False`, wildcard CORS `*`, zero auth) | **Rejected** — unmitigated browser-tab RCE; HTTP transport explicitly banned. |

### Rationale & Reuse Compatibility Decision
`extend-owner` on `agentic-gateway` (`gateway-resolution`) matching `hyperframes`/`hitpay`/`moomoo-market-rest`, paired with generalizing `agentic-graph/mcp/external-tool-*`. No new package or daemon is created (extraction requires two independent host consumers). **Reversibility & Revisit Trigger**: Single-PR git revert per repo; revisit only if a second independent repo outside `agentic-graph` requires native `stdio` 3D hosting or upstream ships an authenticated, DNS-rebinding-protected, sandboxed Streamable HTTP server.

### TCO Impact (Separate Deployment Models — Unblended)
| Dimension | Refined Option B (Local `stdio` Device) | Refined Option B (Paired Relay via Graph PR 975) | Best FOSS Alt: Option A (Self-Managed Daemon) | Delta / 12 mo |
|---|---|---|---|---|
| Infra / Egress cost | `$0/mo` (local workstation) | `$0/mo` (reuses free-tier paired relay) | `$0/mo` (local) | `$0` |
| Token cost (Gateway/Host) | `$0/mo` (`0` tokens on contract/read/template) | `$0/mo` (Gateway/Relay layer) | `$0/mo` | `$0` |
| Ops / Maintenance burden | Low (pin SHA bumps) | Low (reuses existing paired relay) | High (new daemon lifecycle + duplicate SDK) | Lower ops |
| Vendor / License risk | Low (MIT; GPL-3.0 external subprocess only) | Low (MIT; GPL-3.0 external subprocess only) | Med (breaks browser-portable boundary) | Lower risk |

### Consequences
- **Positive**: Preserves zero-dep browser+Node portability in `agentic-gateway`; browser Canvas validates risk tiers and losses offline; eliminates `--transport http` CORS RCE; clean MIT/GPL-3.0 process boundary.
- **Negative**: Non-Graph consumers wanting live execution must consume `agentic-graph`'s host or supply their own `stdio` host honoring `verifyBlenderHostGrant`.
- **Neutral**: Upstream tool schema additions require a pinned contract revision bump across Stage 1 -> Stage 2 -> Stage 3.

---

## MVP — Phased Slice & Roadmap
**Projects**: `AC-GW-01..05`, `AC-GR-01..06` · TAD components above · `ADR-001` at `BLENDER-MCP-INTEGRATION-001@0.1.0`.
- **Demo Skeleton** (`<= 120s` total): Hook (`15s`: offline `creative/blender-mcp` discovery shows 3 routes & explicit losses) -> Probe (`20s`: negative Tier-3 Python RCE & `render_viewport_to_path` calls fail closed without HMAC grant) -> Reveal = `VCC-GR-02` + `VCC-GR-05` (`45s`: approved read-only scene inspection projects `Blender*` graph nodes with `mcp-snapshot` provenance and captures PNG screenshot) -> `[approve bounded GLB export & inspect in Canvas 3D]` (`25s`) -> Close (`15s`: `GameXR`-budget-verified `.glb` receipt + `$0` cost log).
- **Domain-Object Rubric**: `unassessed` (blocker: no Stage 1/2 code or timed pilot yet).
- **Min-viable scope**: Stage 1 (`agentic-gateway` P0) + Stage 2 (`agentic-graph` P0–P1). **Won't (this increment)**: HTTP transport, raw TCP `:9876` client, `.blend`/USD parser, hosted production deploy.

| Phase / Stage | Pain / Rank | Reuse / Delta / Owner | Prerequisite / Exit VCC | Bounds (ETA / Caps / Wait) | Planned ADLC `--write=` Paths & Rollback |
|---|---|---|---|---|---|
| **Stage 1 / P0** (`agentic-gateway`) | Evidenced (`#14`); Rank 1 | Extend `profiles.json` + new `connectors/blender-mcp.mjs` (`agentic-gateway`) | Approved plan / `VCC-GW-01..05` | `60m` · `<= 6` files · `< 600` L/file · `$0` · `0` deps | `connectors/blender-mcp.mjs,connectors/profiles.json,package.json,test/blender-mcp.test.mjs,test/provider-connectors.test.mjs,README.md` (revert SHA) |
| **Stage 2 / P0** (`agentic-graph`) | Evidenced (`#13`); Rank 1 | Pin Stage 1 SHA in `mcp/package.json` & `canvas/package.json`; generalize `mcp/external-tool-*` (`agentic-graph`) | Stage 1 SHA / `VCC-GR-01..03` | `90m` · `<= 10` files · `<= 80 KiB` · `$0` | `mcp/package.json,canvas/package.json,package-lock.json,mcp/external-tool-*.js,mcp/__tests__/external-tool-blender-*.test.mjs` |
| **Stage 2 / P1** (`agentic-graph`) | Evidenced (`#13`); Rank 2 | Binary PNG + `blender-artifact-stager.js` + `3d` media schema + snapshot ingestor + edge-fidelity fix (`agentic-graph`) | Stage 2 P0 / `VCC-GR-04..05` | `90m` · `<= 10` files · `<= 90 KiB` · `$0` | `mcp/server.js,mcp/blender-artifact-stager.js,mcp/agent-graph/contract.mjs,mcp/agent-graph/blender-snapshot-ingestor.mjs,contracts/media-artifact.schema.js,contracts/agentic-os-document.schema.js,canvas/src/lib/graph/types.ts,contracts/__tests__/*.test.mjs,mcp/__tests__/agent-graph-blender-*.test.mjs` |
| **Stage 2 / P2** (`agentic-graph`) | Should; Rank 3 | Extend `host-transport.mjs` (`/__agentic_graph_blender_mcp/*`), vetted GLB export -> `GlbAssetModel` + `GameXR` manifest + flight v3 (`agentic-graph`) | Stage 2 P1 / `VCC-GR-06` | `90m` · `<= 10` files · `<= 80 KiB` · `$0` | `mcp/agent-graph/host-transport.mjs,canvas/viteExternalMcpBridge.ts,canvas/src/features/agent-ready/externalMcp*.ts,canvas/src/lib/assets/glbAssetRuntime.ts,canvas/src/__tests__/blender*.test.ts*,.agentic-os-flight.json` |
| **Stage 2 / P3** (`agentic-graph`) | Could; Rank 4 | Drift polling, pre-mutation undo guard, Canvas UI & read-only WebMCP (`agentic-graph`) | Stage 2 P2 + live pilot / `VCC-GR-01..06` | `75m` · `<= 8` files · `<= 60 KiB` · `$0`; **External wait**: local Blender `>= 5.1.0` + add-on (no ETA) | `canvas/src/features/panels/views/externalMcpToolServerDocs.ts,canvas/src/features/three/SpatialWorkspaceReview.tsx,canvas/src/features/agent-ready/xrSceneWebMcpTools.ts,mcp/blender-session-guard.js,canvas/src/__tests__/blenderUi*.test.tsx` |
| **Stage 3** (`agentic-os`) | Governance; Rank 5 | Register `mcp/package.json` reuse in `fleet-ownership.json` + bump `owner-reuse.json` (+ optional P3 dictionaries) (`agentic-os`) | Stage 2 merge / `npm run evals && npm run fleet:reuse && npm run check` | `30m` · `<= 5` files · `$0` · `0` always-load edits | `catalog/fleet-ownership.json,catalog/owner-reuse.json` (plus optional `catalog/dictionaries/DICTIONARY-*.md`) |

---

## GTM — Solo-Operator Pilot & Validation Posture
**Projects**: MVP slice (`BLENDER-MCP-INTEGRATION-001@0.1.0`) · **Target Segment**: Local 3D technical artists & AI-assisted spatial authors using FOSS local tooling (`$0` local-first increment).

| Stream | Segment exists now | Distance to first dollar | Mechanism | Demand | Collected revenue |
|---|---|---|---|---|---|
| `S-01` Local FOSS 3D Authoring Workflow | yes | Deferred (internal/local utility first) | unvalidated | unvalidated | none |

- **Learn loop**: Complete Stage 1 + Stage 2 P0–P2 offline checks -> run 1 timed local pilot on Blender `>= 5.1.0` (measuring TTV steps, elapsed time, failed/repeated actions, and zero-spend bounds) -> record successor Context before evaluating any paid/hosted workflow. Paid infrastructure is explicitly rejected until buyer WTP evidence exists.

---

## From-0-to-1 Coverage Record (`BLENDER-MCP-INTEGRATION-001@0.1.0`)

### Venture Snapshot
| As of · stage | Customer / payer · offer / channel | Last outcome · evidence | Delivery owner · next business outcome | Riskiest H-id · threshold / window | Cash / time bound · source | Next decision · trigger |
|---|---|---|---|---|---|---|
| `2026-12-05` · discover | Local 3D author · `$0` local FOSS MCP workflow (`S-01`) | Cross-repo audit complete (`#10`, `#12`–`#15`) · read-only | `agentic-graph` · Stage 1 + Stage 2 P0–P1 mock-verified MVP | `H-01` (3D scene projection reduces context switching) · `<= 4` TTV steps in timed pilot | `$0` cash / `330m` active ETA (Stages 1–2 P0–P2) · MVP Roadmap | Authorize Stage 1 `agentic-gateway` lane · user approval of this ADR+PRD |

**Join**: `BLENDER-MCP-INTEGRATION-001@0.1.0` · **As of**: `2026-12-05` · **Owner**: `agentic-graph`
**0**: Grounded cross-repo readiness gaps (`#10`–`#15`) with unvalidated user workflow hypothesis · **1**: Offline-verified Stage 1 + Stage 2 P0–P2 local 3D MCP integration + 1 timed local pilot (`<= 4` TTV steps, `$0` spend).

| Domain ID | Decision | Source section@revision | Evidence / gap | Owner | Next check / trigger |
|---|---|---|---|---|---|
| C01 Purpose, customer & pain | covered | PRD@0.1.0 | Grounded codebase gaps (`#12`–`#14`); workflow hypothesis marked unvalidated | `agentic-graph` | Timed local pilot post-P2 |
| C02 Market & timing | deferred | GTM@0.1.0 | Deferred: `$0` local FOSS engineering increment; no commercial sizing until pilot | `agentic-graph` | Revisit after `H-01` pilot |
| C03 Offer & alternatives | covered | ADR-001@0.1.0 | Refined Option B vs Option A vs Option C (`pass`/`fail-*` gates) | `agentic-gateway` | ADR revisit triggers |
| C04 Product & experience | covered | PRD@0.1.0 | Journeys, Must stories, `VCC-GW-01..05`, `VCC-GR-01..06`, TTV row | `agentic-graph` | Stage 1 & 2 test suites |
| C05 Architecture & data | covered | TAD@0.1.0 | 5 flows classified, Topology + Mermaid, 26-tool & ontology contracts, acyclic order | `agentic-graph` | Stage 1–3 conformance checks |
| C06 Quality, security & AI | covered | TAD@0.1.0 | `stdio`-only, `render_viewport_to_path` override, HMAC RCE gate, breaker, `GPL-3.0` seam | `agentic-gateway` | Adversarial test fixtures (`VCC-GW-04`, `VCC-GR-02`) |
| C07 Decisions & tradeoffs | covered | ADR-001@0.1.0 | Non-compensatory outranking, reuse decision, rollback & revisit trigger | `agentic-gateway` | Second-consumer or upstream HTTP auth change |
| C08 Smallest validated slice | covered | MVP@0.1.0 | Stage 1 + Stage 2 P0–P1 slice, Demo Skeleton, rubric `unassessed` | `agentic-graph` | Local rung -> `dev-proven` |
| C09 Acquisition through retention | deferred | GTM@0.1.0 | Deferred: no paid acquisition/funnel in `$0` local FOSS increment | `agentic-graph` | Revisit only if buyer WTP emerges |
| C10 Business operations | covered | TAD@0.1.0 | Local-first delivery, paired relay limits, flight v3 preflight, rollback per lane | `agentic-graph` | `.agentic-os-flight.json` gate |
| C11 Organization & obligations | covered | TAD + ADR-001@0.1.0 | MIT vs `GPL-3.0-or-later` out-of-process `stdio` isolation; OS-user sandbox disclosure | `agentic-os` | `fleet:reuse` & license boundary review |
| C12 Financial viability | covered | ADR-001 + GTM@0.1.0 | Unblended deployment TCO (`$0/mo`, `0` contract/read tokens); revenue `none` | `agentic-graph` | Post-pilot cost ledger |
| C13 Capital & milestones | deferred | MVP + GTM@0.1.0 | Bootstrapped at `$0`; no funding ask; phased milestones in MVP Roadmap | `agentic-graph` | Revisit only if infra spend > `$0` |
| C14 ADLC execution | covered | TAD + MVP@0.1.0 | Exact `--write=` lane paths, budgets, Deploy Boundaries `closed`, Stage 1->2->3 order | `agentic-os` | `npm run lane -- --plan=...` admission |
| C15 Audience projections | not-applicable | GTM@0.1.0 | No Pitch Deck / Business Plan / Financial Model needed for internal engineering ADR+PRD (reviewer: Verifier) | `agentic-graph` | Revisit if external audience decision arises |
| C16 Learning & next increment | covered | MVP + GTM@0.1.0 | `H-01` threshold (`<= 4` TTV steps), `OPEN_DESYNC`/rollback stop conditions, external wait | `agentic-graph` | Post-P2 timed pilot receipt |

**Coverage**: `16/16` dispositioned; `12/15` applicable covered (`3` deferred: `C02`, `C09`, `C13`; `1` not applicable: `C15`).
**Local / delivered readiness**: `undocumented` / `undocumented` (kept separate from coverage; advances only on executed Evidence References).
