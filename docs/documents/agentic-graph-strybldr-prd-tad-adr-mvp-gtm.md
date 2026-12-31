---
title: "agentic-graph Strybldr - PRD and TAD"
doc_type: "PRD-TAD-ADR-MVP-GTM"
id: "agentic-graph-strybldr-prd-tad"
version: "0.2.2"
status: "implementation-contract"
created: "2026-05-29"
updated: "2026-12-31"
author: "airvio / joohwee"
domain: "agentic-graph"
lang: "en-US"
frontmatter_contract: "required"
deployment_topology: "Dev -> Prod -> Cloudflare"
dev_root: "$GITHUB_ROOT/agentic-graph"
prod_mirror: "$GITHUB_ROOT/huijoohwee/content/agentic-graph"
cloudflare_route: "https://airvio.co/agentic-graph"
source_repo: "https://github.com/huijoohwee/agentic-graph"
timebox: "3-hour hackathon"
orientation:
  - "solo-dev"
  - "AI-native"
  - "min-viable-max-value"
  - "TCO-zero"
  - "FOSS-first"
  - "token-economical"
  - "harness-first"
constraints:
  - "native in-repo"
  - "reuse existing import, source-files, storyboard, and BytePlus owners"
  - "no hardcoded demo image"
  - "no new mandatory paid service"
  - "no biometric identity persistence"
tags:
  - "strybldr"
  - "storyboard"
  - "image-to-video"
  - "visual-grounding"
  - "transformers-js"
  - "detr"
  - "human-detection"
  - "byteplus-modelark"
related:
  - "huijoohwee.github.io/guidelines/prd-tad-adr-mvp-gtm-guidelines.md"
  - "docs/documents/agentic-graph-query-prd-tad-adr-mvp-gtm.md"
date: "2026-09-12"
owner: "Product maintainers"
continuity_id: "PLAN-AGENTIC-GRAPH-STRYBLDR-PRD-TAD-ADR-MVP-GTM"
local_rung: "undocumented"
delivered_rung: "undocumented"
lane: "authoring"
universal_scope: false
worktree_id: "device-cba000d3779d--planning-v27"
agent_id: "codex-01a0940a"
guideline_revision: "2.7.0"
guideline_source: "https://github.com/huijoohwee/huijoohwee.github.io/blob/e8d2a10a8d3e5735c43edf350a22523df05fdf91/guidelines/prd-tad-adr-mvp-gtm-guidelines.md"
reviewed_source_revision: "7fb85741121d8c2886027e4a630d013ba91c1027"
previous_document_version: "0.2.1"
prd_revision: "0.2.2"
tad_revision: "0.2.2"
adr_revision: "0.2.2"
mvp_revision: "0.2.2"
gtm_revision: "0.2.2"
---

# agentic-graph Strybldr - PRD and TAD

## Document Map

This combined PRD/TAD follows `$GITHUB_ROOT/huijoohwee.github.io/guidelines/prd-tad-adr-mvp-gtm-guidelines.md`. It defines a 3-hour hackathon slice for agentic-graph Strybldr: import an image, reverse engineer it into editable storyboard element cards, let the user update those cards, and generate or hand off a bounded video request through the existing BytePlus ModelArk run owners.

The contract is intentionally implementation-facing. It names the reusable owners, verifies economic constraints, and keeps the architecture neutral to project, file, and demo-image specifics.

## Executive Summary

Strybldr converts one imported image into a source-backed storyboard and video-generation handoff. The MVP must reuse agentic-graph’s existing Launch import, queryable-corpus media source units, Source Files parsing, Storyboard renderer, Floating Panel shell, settings/integrations, and BytePlus video-generation task owner.

The AI-native harness order is:

1. Local FOSS object detection with `transformers.js` and `Xenova/detr-resnet-50`.
2. Local privacy-safe human geometry with the pose model that Motion Control already ships.
3. Optional BytePlus ModelArk Visual Grounding for ambiguous elements only.
4. Existing BytePlus ModelArk video task generation after user approval.

Base operation must not require a new backend, paid API call, hardcoded image, or duplicate workspace.

## Product Requirements

### Problem

Solo builders often have one reference image that encodes a product state, scene, mood, or concept. Turning that image into a short video demo usually requires manual object identification, storyboard writing, prompt formatting, and provider-specific retries. That wastes hackathon time and creates untracked cost.

### Hypothesis

If agentic-graph can import one image, produce editable element-level storyboard cards, and generate or prepare one bounded video handoff from the approved cards, then a solo dev can demo an AI-native image-to-video orchestration loop with high ROI, zero mandatory monthly TCO, and visible provenance.

### Personas

| Persona | Job To Be Done | Constraint |
|---|---|---|
| Solo founder | Convert one concept image into a video demo quickly. | Needs the smallest shippable loop. |
| Hackathon builder | Show perception, storyboard editing, and video orchestration. | Must be demoable in 3 hours. |
| Creative operator | Correct detected elements before expensive generation. | Needs editable evidence, not a black box. |
| agentic-graph maintainer | Extend existing surfaces without drift. | Must reuse shared owners. |

### User Journey

| Stage | Action | Touchpoint | Pain Point | Opportunity |
|---|---|---|---|---|
| Trigger | User has a reference image. | Toolbar -> Launch | Manual reverse engineering is slow. | Import one image as source truth. |
| Ingest | User imports the image. | Source Files | Image metadata alone is not storyboard-ready. | Start a Strybldr run from the source unit. |
| Detect | User chooses Find objects; the system extracts local visual evidence. | Media panel | Raw labels vary in confidence. | Expose confidence and source boxes. |
| Storyboard | System creates cards. | Strybldr Mode | One-shot prompts are hard to trust. | Project element cards into Storyboard. |
| Update | User edits cards and order. | Storyboard cards | Generation often happens too early. | Require approval before video handoff. |
| Generate | System compiles one bounded video request. | BytePlus run owner | Video APIs can be slow or costly. | Reuse existing provider settings and fallback. |

### Epics And Acceptance Criteria

#### PRD-STB-E01 - Image Import

As a hackathon builder, I want to import an image through Launch so it becomes a traceable Strybldr source.

Acceptance criteria:

- Given a PNG, JPEG, WebP, GIF, or AVIF image, when Import Image runs, then agentic-graph creates a corpus media source unit with original name, MIME hint, byte size, source path, and source-unit ID.
- Given the source unit exists, when Strybldr starts, then the run links to that source-unit ID and does not create a duplicate workspace.
- `/goal`: imported image produces one Strybldr run linked to one corpus source unit.

#### PRD-STB-E02 - Local Detection First

As a solo founder, I want FOSS local detection before paid grounding so that cloud spend is optional.

Acceptance criteria:

- Given an imported image, when local object detection is requested, then the harness uses `pipeline("object-detection", "Xenova/detr-resnet-50")` and emits label, score, normalized box, provider, and evidence kind.
- Given human-like regions are present, when Human analysis is requested, then only non-identifying geometry can be emitted.
- Given local confidence is sufficient, when storyboard cards are compiled, then ModelArk Visual Grounding is skipped unless explicitly requested.
- `/goal`: run log proves local detection precedes any paid ModelArk grounding call.

#### PRD-STB-E03 - Editable Storyboard

As a creative operator, I want detected elements to become storyboard cards so I can inspect and correct the story before generation.

Acceptance criteria:

- Given Strybldr evidence, when the parser runs, then it creates graph nodes with `title`, `summary`, `action`, `prompt`, `mediaUrl`, `references`, `lane`, `order`, `strybldrRunId`, `strybldrSourceUnitId`, `strybldrElementId`, `sourceBox`, `confidence`, and `evidenceKind`.
- Given Strybldr Mode is active, when cards render, then Source, Storyboard, and Elements lanes are visible through the shared Storyboard surface.
- Given a runtime-ready Strybldr demo declares `kgParserRoutingContract`, when the parser runs, then parser logic, routing keys, diagram kinds, surfaces, edges, and fork policy come from opening frontmatter rather than filename heuristics or body-side graph mirrors.
- Given a user edits card text/order, when the graph updates, then video prompt compilation reads the updated graph rather than a detached prompt.
- Given a user invokes `/`, `@`, or `#` while inline-editing a Source, Storyboard, Runtime, Publish, or Elements card field, when the shared command menu opens, then the same slash, variable, keyword, image, and video actions used by Markdown Viewer/WYSIWYG and Workflow Manager graph fields are available without a Strybldr-local command fork.
- Given a user chooses `@` image or video insertion from inline card editing, when the command resolves an imported or indexed media candidate, then images persist as `![alt](url)` and videos persist as `<video src="..." poster="..." title="..." controls></video>` through markdown/frontmatter-backed card overrides and reappear with thumbnail-backed references after Storyboard or Strybldr reprojection.
- Given a user opens `#` keyword commands while editing a card field, when reusable storyboard or workflow keywords exist elsewhere on the board, then the command menu still offers the full graph-backed reusable keyword inventory instead of only the currently selected card or subgraph.
- Given Storyboard cards expose Run, Update KV entry, Open sidepane, Convert to loop, Duplicate, Clear output, Help, or Remove, when the toolbar renders, then Storyboard reuses the shared Storyboard Widget toolbar surface plus shared Storyboard action, binding, presentation, and props helpers rather than rebuilding per-card action choreography or visual config inline.
- Given Storyboard cards render inside the shared Viewer/Workspace data-view ecosystem, when the user opens FloatingPanel `View`, then Storyboard and Editor Workspace/Kanban reuse the same data-view settings owners, hover-revealed `New Record` behavior, and persisted table/kanban config instead of mounting Storyboard-local settings or duplicate Kanban utilities.
- Given a user opens FloatingPanel Camera, drags the camera handle around its sphere, and clicks `Reframe`, then camera orbit coordinates, angle, level, shot size, and optional note persist on the selected graph node as `strybldrCamera` and synchronize with the live Three camera without any second XR camera editor.
- Given a user changes Camera framing, invokes an XR X/Y/Z view command, manually orbits the XR canvas, switches between FloatingPanel Camera and XR, or leaves and re-enters XR Mode, then the sole Camera editor and the live Three camera converge on the same framing snapshot; reverse synchronization waits for OrbitControls damping to settle, repeated axis commands recenter, and `Reframe` is the only graph/history write.
- Given the Camera sphere renders, when the active camera is at longitude `0`, `45`, `90`, `135`, `180`, `225`, `270`, or `315` and latitude `-90`, `-45`, `0`, `45`, or `90`, then the draggable handle, active meridian, active latitude, SVG ray polygon, and selected Wide/Medium/Close-up image frame all resolve from the shared 3D degree-grid camera geometry owner rather than renderer-local 2D offsets.
- `/goal`: Storyboard canvas displays cards derived from image evidence with editable properties.

#### PRD-STB-E04 - Bounded Video Handoff

As a user, I want one approved storyboard to compile into one bounded video request or fallback artifact.

Acceptance criteria:

- Given approved cards, when Toolbar Run All or Generate Video is requested in Strybldr Mode, then only approved card text and references are compiled.
- Given BytePlus ModelArk is configured, when the run is submitted, then existing video task settings and endpoint owners are reused.
- Given credentials are missing or the provider fails, when generation is requested, then the fallback includes approved storyboard, compiled prompt, and error reason.
- Given the workflow contains fork, review, runtime, or publish edges, when Storyboard/Strybldr surfaces render, then those edges remain source-owned `graphData.edges` projected through the shared surface and are not rewritten into renderer-local aliases.
- `/goal`: approved storyboard compiles into one video task or structured fallback.

#### PRD-STB-E05 - Observability And Economics

As a maintainer, I want time, token, and provider-cost observability so the demo proves economic discipline.

Acceptance criteria:

- Given a Strybldr run, when it completes, then logs include model names, elapsed time, cache hits, paid-call count, and cost fields when available.
- Given the same source hash is analyzed again, when cached results are valid, then cache hit is recorded.
- Given budget limits are exceeded, when generation is attempted, then a circuit breaker blocks unapproved spend.
- `/goal`: run artifacts expose elapsed time, paid-call count, cache hit state, and cost fields.

## Scope

### Must

- Add Launch -> Import Image.
- Add Canvas View Mode -> Strybldr Mode.
- Add Floating Panel -> Strybldr.
- Generate a Strybldr Markdown source artifact from imported image source units.
- Parse Strybldr Markdown into Storyboard-compatible graph cards.
- Offer **Find objects** in Media for an imported image, using `transformers.js` with `Xenova/detr-resnet-50` and the shared Motion Control pose model.
- Reuse existing BytePlus video-generation owners for final handoff.

### Should

- Keep local image files in a transient registry for same-session browser ML analysis.
- Preserve source-unit provenance on every card.
- Use shared semantic-key helpers for graph cache identity.
- Default to no paid cloud grounding.

### Could

- Add explicit ModelArk Visual Grounding refinement UI.
- Add merge/split element operations beyond generic card editing.
- Add provider-neutral video handoff adapters.

### Won't

- Add a new backend service.
- Store biometric identity, face descriptors, demographic inference, emotion labels, or embeddings.
- Hardcode a demo image, route, file name, or provider key.
- Create duplicate import paths outside Source Files.

## ROI And TCO

ROI formula from the guideline:

```text
ROI Score = (User Impact x Reach) / (Build Hours + Monthly TCO + Token Cost / Month)
```

Hackathon estimate:

| Feature | Impact | Reach | Build Hours | Monthly TCO | Token Cost | ROI Posture |
|---|---:|---:|---:|---:|---:|---|
| Import Image -> Strybldr cards | 5 | 1 | 1.5 | 0 | 0 | High |
| Local DETR and pose analysis | 4 | 1 | 1.0 | 0 | 0 | High |
| BytePlus video handoff | 4 | 1 | 0.5 | 0 fixed | per run | Medium, user-approved |

The base loop remains TCO-zero. Paid spend is opt-in and visible.

## Technical Architecture

### Component Inventory

| Component | Owner | Responsibility |
|---|---|---|
| Launch Image Import | `canvas/src/lib/toolbar/LaunchDropdown.impl.tsx` | Expose image picker and call workspace bridge. |
| Workspace Image Action | `canvas/src/features/markdown-workspace/useWorkspaceFileActions/importActions.ts` | Import image through shared local import, generate Strybldr Markdown, switch UI to Strybldr. |
| Workspace Bridge | `canvas/src/features/markdown-explorer/workspaceActionBridge.ts` | Provide `importLocalImages` without coupling Launch to workspace internals. |
| Strybldr Feature Owner | `canvas/src/features/strybldr/*` | Types, Markdown serialization, parser, local file registry, local vision harness, panel view. |
| Shared Camera Framing Owner | `canvas/src/features/strybldr/StrybldrCameraFramingSection.tsx`, `canvas/src/features/strybldr/cameraFramingRuntime.ts`, `canvas/src/lib/camera/cameraFramingPose.ts`, `canvas/src/features/three/cameraFramingControlsRuntime.ts`, `canvas/src/features/three/cameraControlsProfile.ts`, `canvas/src/features/strybldr/StrybldrCameraPanel.tsx`, `canvas/src/features/strybldr/strybldrCamera.ts` | Sole owner for board/card selection, camera draft state, `strybldrCamera` graph persistence, compatible XR orbit constraints/up vectors, settled reverse synchronization, and bidirectional live Three camera pose application; compile saved framing values into media handoff prompts. |
| Camera, XR, and Timeline projections | `canvas/src/features/strybldr/StrybldrCameraFloatingPanelView.tsx`, `canvas/src/features/command-menu/XrMediaLibraryPanel.tsx`, `canvas/src/features/three/SpatialAssetToolsPanel.tsx`, `canvas/src/features/gitgraph/TimelineBottomPanelView.tsx`, `canvas/src/features/three/XrTimelineSceneLane.tsx` | Keep Camera as the sole camera FloatingPanel while Media 3D owns XR assets and spatial tools; XR motion, Scene, and Runtime reuse the canonical BottomPanel Timeline player, and no duplicate XR FloatingPanel, camera editor, standalone XR player, or dedicated BottomPanel XR route remains. |
| Shared Camera Geometry | `canvas/src/lib/camera/orbitSphere.ts` | Resolve degree-grid longitude/latitude points, 3D orbit vectors, frame-aware handle positions, ray target intersections, polygon footprints, hit-testing, drag snap, and active latitude/meridian metadata for shared Camera and XR framing. |
| Parser Registry | `canvas/src/features/parsers/default.ts` | Register Strybldr parser before generic Markdown. |
| Renderer Registry | `canvas/src/lib/config.render.ts` | Keep canonical `storyboard` renderer ownership; Strybldr remains parser/workflow/panel identity on the shared Storyboard surface. |
| Storyboard Surface | `canvas/src/components/StoryboardCanvas*` | Render cards through existing storyboard model and kanban editing. |
| Storyboard Toolbar Reuse | `canvas/src/components/StoryboardCanvas/storyboard*Action*.ts`, `storyboardToolbarActionBindings.ts`, `storyboardToolbarPresentation.ts`, `storyboardToolbarProps.ts` | Reuse the shared Storyboard Widget toolbar surface while keeping Storyboard-specific action routing, card-scoped bindings, and presentation/visual props in neutral helpers instead of inline card-loop choreography. |
| Shared Command Menu Catalog | `canvas/src/lib/command-menu/*` | Centralize `/`, `@`, and `#` command definitions, search, grouping, keyword tokens, and media/reference insertion payloads for Storyboard cards, Workflow Manager graph fields, and Markdown surfaces. |
| Card Inline Command Bridge | `canvas/src/lib/cards/CardInlineTextCommandMenus.tsx`, `canvas/src/lib/cards/CardInlineTextEditor.tsx` | Bind shared `/`, `@`, and `#` command menus into inline card editing and commit accepted actions through card-owner persistence. |
| Shared Viewer Edit Surface | `canvas/src/lib/markdown-core/ui/markdownContentEditableSurface.ts`, `canvas/src/lib/markdown-core/ui/MarkdownInlineTextEditSurface.tsx`, `canvas/src/lib/command-menu/inlineMediaUrlIdentity.ts`, `canvas/src/lib/cards/CardInlineTextEditor.tsx`, `canvas/src/components/RichMediaPanelTextSurface.tsx` | Reuse one neutral contenteditable selection, caret, placeholder, invocation-chip, media-chip, and canonical media-URL identity runtime across Editor Workspace Viewer, Storyboard cards, Rich Media Panel text, and other `2D Renderer: *` card consumers. `CardInlineTextEditor` defaults to this Viewer-parity surface; renderer owners retain persistence only and do not re-project spacing or caret state. Tokenized projections share source identity for duplicate prevention without replacing distinct existing media. |
| Shared Data-view / Kanban Utilities | `canvas/src/features/markdown-workspace/data-view/*`, `canvas/src/lib/graph-data-table/*`, `canvas/src/lib/kanban/*` | Keep Storyboard, Editor Workspace Multi-dimensional Table/Kanban, and FloatingPanel `View` on the same header/settings/new-record and row/column utility owners instead of surface-local forks. |
| Floating Panel | `canvas/src/lib/toolbar/ToolbarToolMenu.impl.tsx` | Host Strybldr review and analysis controls. |
| Floating Panel Media | `canvas/src/lib/toolbar/ToolbarToolMenu.impl.tsx` | Host the right-of-`View` rich-media browser using the shared FloatingPanel Geo KTV-style layout and the same media candidate resolver consumed inline. |
| Toolbar Run All | `canvas/src/components/Toolbar.tsx` and `canvas/src/features/canvas/utils.ts` | Reuse the shared workflow Run All event for Storyboard Widget and Strybldr. |
| BytePlus Video Owner | `canvas/src/features/chat/byteplusRunGeneration.ts` | Existing bounded video task generation and polling. |

### Data Flow

```mermaid
flowchart LR
  A["Launch: Import Image"] --> B["Workspace local import"]
  B --> C["Corpus media source unit"]
  C --> D["Strybldr Markdown artifact"]
  D --> E["Strybldr parser"]
  E --> F["Storyboard graph cards"]
  F --> G["Strybldr Mode / Strybldr panel"]
  G --> H["User updates cards"]
  H --> I["Approved video prompt"]
  I --> J["BytePlus video task or fallback"]
```

### Harness Contracts

#### Local Object Detection Harness

Input:

```ts
type Input = { image: HTMLCanvasElement; sourceUnitId: string; threshold?: number }
```

Output:

```ts
type Output = Array<{
  id: string
  sourceUnitId: string
  label: string
  confidence: number
  sourceBox: { xmin: number; ymin: number; xmax: number; ymax: number; unit: "percentage" } | null
  evidenceKind: "local-object-detection"
  provider: "transformers-detr"
}>
```

Action: **Find objects** in Media lists up to 12 objects for review. **Create storyboard** then makes one card for each. A storyboard that was already created keeps its cards and edits.

Runtime: the model engine loads from this site and the image is read through an image element, because the site's security policy blocks CDN scripts and `blob:` fetches. The pinned 43 MB model comes from huggingface.co on first use. The image is never uploaded.

Fallback: report that no objects were found and keep the source-metadata cards. A failed model download can be retried.

#### Human Geometry Harness

Input: the same image plus the detected `person` boxes.

Output: the person's existing card with posture words added (how much of the body shows, which arms are raised), `evidenceKind: "local-human-geometry"` and `provider: "litert-blazepose"`. Body points are not stored.

Fallback: keep the plain detected person when the pose is uncertain or its model is unavailable.

Forbidden output: face descriptors, identity matches, age, gender, race, emotion, demographic fields, or biometric embeddings.

#### Optional ModelArk Visual Grounding Harness

Input: source image reference plus low-confidence element proposals.

Output: refined element labels/boxes with `evidenceKind: "modelark-visual-grounding"`.

Circuit breaker: max one refinement pass per user action; no automatic cloud retries.

### Strybldr Markdown Contract

Strybldr artifacts are normal Markdown files with YAML frontmatter and a fenced JSON payload:

````markdown
---
kgStrybldrStoryboard: true
kgCanvasRenderMode: "2d"
kgCanvas2dRenderer: "storyboard"
strybldrRunId: "strybldr-..."
---

```json strybldr-storyboard
{ "version": 1, "runId": "...", "sources": [], "elements": [] }
```
````

Parser output must include graph metadata:

```json
{
  "kind": "strybldr-storyboard",
  "parserId": "strybldr-storyboard",
  "kgCanvasRenderMode": "2d",
  "kgCanvas2dRenderer": "strybldr",
  "graphSemanticKey": "..."
}
```

### Deployment Topology

| Stage | Path | Requirement |
|---|---|---|
| Dev | `$GITHUB_ROOT/agentic-graph` | Implement, typecheck, focused tests, browser smoke. |
| Prod mirror | `$GITHUB_ROOT/huijoohwee/content/agentic-graph` | Sync built/static output only after validation. |
| Cloudflare | `https://airvio.co/agentic-graph` | Publish only with correct Wrangler credentials and live smoke. |

## ADRs

### ADR-STB-001 - Reuse Storyboard Surface

Decision: `storyboard` is the canonical 2D renderer ID for Strybldr-capable documents; Strybldr-specific behavior is identified by `kgStrybldrStoryboard`, `strybldr-storyboard` parser metadata, and the Strybldr panel/workflow owners.

Rationale: new UX label, no duplicate renderer. Lower build time, lower regression risk, no extra bundle surface.

Naming directive: use `storyboard` for renderer ids, Canvas View labels, generated frontmatter, and import presets. Strybldr remains a workflow and panel name only; do not add storyboard aliases or compatibility remaps.

TCO/FOSS: zero new service, zero paid cost.

### ADR-STB-002 - Markdown Artifact As Source Of Truth

Decision: Strybldr runs serialize into Markdown with a JSON payload and parse back into GraphData.

Rationale: Source Files, parser cache, graph composition, and export behavior already exist.

TCO/FOSS: zero backend storage, no paid database.

### ADR-STB-003 - Local FOSS First

Decision: DETR and Human run locally before optional ModelArk grounding.

Rationale: avoids token/API spend, works offline after model assets are available, and gives visible provenance.

TCO/FOSS: FOSS-first; paid call requires user action.

### ADR-STB-004 - Privacy-Safe Human Geometry

Decision: Human can support pose/person geometry only; identity and demographic outputs are disabled and forbidden.

Rationale: storyboarding needs structure, not identity.

TCO/FOSS: no external identity service; no biometric data retention.

## Quality Attributes

| Attribute | Scenario | Target |
|---|---|---|
| Performance | Import one image and create Strybldr cards. | UI remains responsive; heavy ML runs on explicit user action. |
| Cost | Run base demo without paid credentials. | Zero mandatory API spend. |
| Token economy | Compile video prompt from approved cards only. | No repeated raw-image prompt calls. |
| Privacy | Human geometry is enabled. | No identity, emotion, demographic, or embedding persistence. |
| Reliability | Provider credentials missing. | Storyboard remains usable; video fallback is structured. |
| Maintainability | New surfaces added. | Shared import, parser, renderer, and panel owners remain canonical. |

## Validation Plan

| Gate | Command / Check | Expected |
|---|---|---|
| Parser/unit | `strybldr.markdown.parseStoryboardGraph` | Strybldr Markdown parses to Storyboard graph cards. |
| Renderer registry | `strybldr.renderer.sharedSurfaceRegistry` | `strybldr` maps to Storyboard surface. |
| Launch/panel | `strybldr.launchImage.floatingPanelOwners` | Launch, workspace bridge, and Floating Panel owners are wired. |
| Camera geometry and sync | `strybldr.renderer.sharedSurfaceRegistry` focused camera checks | FloatingPanel Camera alone mounts the framing editor whose 3D degree-grid orbit vectors drive handle, meridian/latitude highlight, frame-aware ray polygon, shot alignment, and synchronized live Three camera poses used by XR. |
| Harness | `strybldr.visionHarness.requiredProvidersPrivacyGuard` | DETR/Human imports and privacy guards exist. |
| Typecheck | `npm --prefix canvas exec tsc -- -p canvas/tsconfig.json --noEmit --pretty false` | Exit 0. |
| Hygiene | `npm run hygiene:check` | Exit 0. |
| Browser smoke | Open local app, use Launch -> Import Image, view Strybldr Mode/Panel, then Toolbar -> Run All. | Cards render and video handoff/fallback completes without runtime errors. |
| Deploy smoke | Open `https://airvio.co/agentic-graph` after publish. | Route loads and no bad runtime requests. |

## Traceability

| PRD Story | TAD Owner | Verification |
|---|---|---|
| PRD-STB-E01 | Launch Image Import, Workspace Image Action | Import Image creates source unit and Strybldr artifact. |
| PRD-STB-E02 | Local Detection Harness, Human Geometry Harness | Provider-specific harness tests and privacy guards. |
| PRD-STB-E03 | Strybldr Parser, Renderer Registry, Storyboard Surface | Strybldr cards render in shared Storyboard surface. |
| PRD-STB-E04 | BytePlus Video Owner | Approved storyboard can compile to existing video handoff. |
| PRD-STB-E05 | Run metadata, semantic keys, tests | Graph metadata and validation gates expose provenance. |

## Open Questions

| Question | Default For Hackathon |
|---|---|
| Should ModelArk Visual Grounding be exposed as a visible button or automatic low-confidence refinement? | Visible user action only. |
| Should binary image bytes be persisted? | No; keep source metadata and transient session file registry. |
| Should video generation be automatic after import? | No; user approval required. |
| Should Storyboard mode be renamed? | Keep existing Storyboard; add Strybldr Mode as image-to-storyboard path. |

## Definition Of Done

- `docs/documents/agentic-graph-strybldr-prd-tad-adr-mvp-gtm.md` has valid YAML frontmatter and stays under repository hygiene budgets.
- `Import Image` exists in Launch and routes through the workspace bridge.
- `Strybldr Mode` exists in Canvas View Mode and maps to the shared Storyboard surface.
- `Strybldr` exists in Floating Panel.
- Imported images generate Strybldr Markdown artifacts with source-unit provenance.
- Strybldr parser emits Storyboard-compatible GraphData with evidence properties.
- FloatingPanel Camera is the sole projection of `StrybldrCameraFramingSection`; it alone reads and writes `strybldrCamera`, derives the selected storyboard card, synchronizes the live Three camera through `cameraFramingRuntime` and `cameraFramingPose`, and uses shared 3D degree-grid geometry. First-class FloatingPanel Animation owns native character-motion/action-path preset controls and package export; Media → 3D retains environment, asset, Gaussian, and spatial tools; the retired FloatingPanel XR route remains absent. BottomPanel Timeline reuses its existing player, playhead, and Scene/Effect lanes for XR motion authoring, camera-mark capture, Scene state, and Runtime state; a standalone XR form/player, dedicated BottomPanel XR, and duplicate camera, board, or update ownership are absent.
- DETR/Human harness files are present and privacy-safe.
- Focused tests and TypeScript pass.
- Dev -> Prod -> Cloudflare status is reported with exact publish result.

## Planning revision — reference implementation

All five roles below consume `PLAN-AGENTIC-GRAPH-STRYBLDR-PRD-TAD-ADR-MVP-GTM@0.2.2`. Existing source and runtime observations retain their original revisions and scope; this documentation update renews no deployment or demand evidence. The guideline is [v2.7.0](https://github.com/huijoohwee/huijoohwee.github.io/blob/e8d2a10a8d3e5735c43edf350a22523df05fdf91/guidelines/prd-tad-adr-mvp-gtm-guidelines.md); the shared maturity rubric loads on demand.

| Role | Owning content at this revision |
|---|---|
| PRD | [Product Requirements](agentic-graph-strybldr-prd-tad-adr-mvp-gtm.md#product-requirements) |
| TAD | [Technical Architecture](agentic-graph-strybldr-prd-tad-adr-mvp-gtm.md#technical-architecture) |
| ADR | [ADRs](agentic-graph-strybldr-prd-tad-adr-mvp-gtm.md#adrs) |
| MVP | [MVP — reference implementation](agentic-graph-strybldr-prd-tad-adr-mvp-gtm.md#mvp--reference-implementation) |
| GTM | [GTM — reference implementation](agentic-graph-strybldr-prd-tad-adr-mvp-gtm.md#gtm--reference-implementation) |

## MVP — reference implementation

Reuse the minimum scope, acceptance conditions and component owners identified above. The demonstration must follow the documented entry, permitted action, durable outcome and readback, including its stated failure/recovery path. Use `npm run hygiene:check` for its actual coverage and the named feature checks in the specification; attach exact source, command, result and authoring/mirror/delivery surface to each VCC before advancing readiness. A source locator or structural check alone proves no user outcome.

Record the observed steps and elapsed time against the existing TTV target. If no target or invocation is stated, the demonstration remains unverified until the document owner supplies it. All four experience criteria are **unassessed** in this authoring review: Core Requirements & Functionality, Innovation & Theme Alignment, Technical Execution & Integration, and Usefulness & Agentic Experience. No scored user observation is attached to this revision; the document owner must capture a timed pilot and criterion-specific evidence.

## GTM — reference implementation

Use the stated persona and pain hypothesis to test one priced pilot in the existing user environment. Keep the documented free/self-serve workflow as the comparison; additional hosting, channels or agent roles require an evidenced constraint or buyer need. Record the buyer’s workaround, frequency, accepted outcome, offered price, observed response and support minutes before ranking a commercial winner. Demand, collected payment and repeat use remain unvalidated by this documentation review; mechanism evidence keeps its narrower original scope. Measure tokens, cash expense and maintenance separately for each proposed deployment model. Feed actual pilot outcomes into a successor Context using the shared four-column planning record.

## Planning gaps — reference implementation

Source review is bounded to repository `7fb85741121d8c2886027e4a630d013ba91c1027`. Confirmed: these referenced artifacts exist at that revision: [`canvas/src/lib/toolbar/LaunchDropdown.impl.tsx`](https://github.com/huijoohwee/agentic-graph/blob/7fb85741121d8c2886027e4a630d013ba91c1027/canvas/src/lib/toolbar/LaunchDropdown.impl.tsx), [`canvas/src/features/markdown-workspace/useWorkspaceFileActions/importActions.ts`](https://github.com/huijoohwee/agentic-graph/blob/7fb85741121d8c2886027e4a630d013ba91c1027/canvas/src/features/markdown-workspace/useWorkspaceFileActions/importActions.ts), [`canvas/src/features/markdown-explorer/workspaceActionBridge.ts`](https://github.com/huijoohwee/agentic-graph/blob/7fb85741121d8c2886027e4a630d013ba91c1027/canvas/src/features/markdown-explorer/workspaceActionBridge.ts). Their existence does not confirm every behavior asserted by the specification.
Experience observations, current VCC execution and buyer/payment evidence are unverified here. This is a bounded planning update, not a full-guideline conformance verdict; historical conformance percentages above apply only to their recorded profile and revision.
