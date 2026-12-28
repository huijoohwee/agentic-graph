---
title: "Agentic Image to Sketch"
doc_type: "PRD-TAD-ADR-MVP-GTM"
version: "1.0.0"
revision: "1.0.0"
date: "2026-12-28"
lang: "en-US"
frontmatter_contract: "required"
owner: "Canvas authoring function"
continuity_id: "agentic-image-to-sketch"
prd_revision: "1.0.0"
tad_revision: "1.0.0"
adr_revision: "1.0.0"
mvp_revision: "1.0.0"
gtm_revision: "1.0.0"
local_rung: "dev-proven"
delivered_rung: "undocumented"
lane: "authoring"
universal_scope: false
lifecycle_status: "draft"
---

# Agentic Image to Sketch

## Decision record

Extend Sketch on Canvas with local raster tracing and a review step for image files and image URLs. The outcome is an editable Canvas drawing that the author can inspect before saving. The first increment serves people turning diagram screenshots and hand-drawn workflows into working graphs.

The record follows the PRD, TAD & ADR Guidelines v3.6.0. Resolve the governing source through Gateway reference `guideline/prd-tad-adr-mvp-gtm`, whose current index pins v3.5.2. The joined record is `agentic-image-to-sketch@1.0.0`. The implementation lives in Graph Canvas. Delivery remains closed. Local evidence and production availability are separate decisions.

## PRD

### Problem and people

An author has a screenshot of a process or an annotated diagram. Recreating its shapes, labels and connections by hand takes repeated actions. The author needs to check the interpretation and continue editing in the existing Canvas. This is a problem hypothesis. No interview, payment or repeat-use evidence has been collected.

### Journey and stories

1. An author selects Sketch on Canvas, chooses Image to Sketch, or opens Import Image or Import URL and selects the image conversion action.
2. The author supplies a raster image by file, paste or URL and compares the trace with the original.
3. The author selects a region, edits its name, excludes noise, and reviews suggested arrows. The author can reverse an arrow, change its endpoints or retain its ink.
4. The author creates a sketch document or applies the drawing to the current Canvas. Cancel leaves the destination unchanged. Undo reverses an applied Canvas turn.

### Acceptance criteria

| ID | Priority | Verifiable completion condition | Evidence reference |
|---|---|---|---|
| V1 | Must | A supported local raster produces positioned editable sketch nodes without embedding the raster in the document, checked by the image-to-sketch unit suite. | `canvas/src/__tests__/imageToSketch.test.ts` covers trace projection and absence of embedded image data. |
| V2 | Must | A reviewed arrow can become a live directed link with corrected endpoints, checked by the image-to-sketch suite and browser review. | Unit suite passed. The `ai-evals.png` browser run reversed an arrow and rendered a connector. |
| V3 | Must | Excluding a region suspends its links and restoring it permits a valid link, checked by the image-to-sketch suite and browser review. | Unit suite passed. Browser review showed 15 links, then 14 after exclusion, then restoration. |
| V4 | Must | The same review opens for an image URL and applying to a Canvas can be undone, checked through the Launch menu. | Local browser check used a controlled same-origin image response and verified the Canvas undo. |
| V5 | Must | The review fits a 360-pixel viewport without horizontal dialog overflow, checked with the browser viewport test. | The `ai-evals.png` browser run measured zero horizontal overflow. |

### Metrics and scope

| Metric | Baseline | Target and check |
|---|---|---|
| Time to value | Manual tracing time unknown | Estimate 4 actions to first preview and 5 to saved sketch. Time a clean first run before sign-off. |
| Review correctness | Unknown | Each accepted link has two existing endpoints. Check the projection tests. |
| Cost | No paid provider required | $0 incremental provider spend for tracing. Confirm no provider calls in the local browser run. |
| Local / delivered readiness | dev-proven / undocumented | Recompute after each changed acceptance check. |

Must reuse the existing Canvas authoring path and sketch marks. Optional OCR suggests names. Its availability depends on the existing browser OCR assets. Handwriting remains vector ink and labels are metadata. Automatic recovery of every text box, arbitrary photo vectorization, and exact chart data extraction are Won't for this increment.

### Pain mapping

| Pain | Hook | Break | Fix | Close | Reuse and value |
|---|---|---|---|---|---|
| Manual diagram recreation, unvalidated | Existing diagram | Shapes and links cannot be edited as a graph | Trace and review locally | Continue in Canvas | Reuse sketch marks and the authoring turn. Measure time saved against manual recreation. |

## TAD

### Owners and contracts

| Component | Owner and source | Responsibility |
|---|---|---|
| Entry | Existing Launch, Canvas preset and chat handlers under `canvas/src` | Route file, URL and preset actions to one review dialog. |
| Trace | `features/graph-editor/imageSketchTrace.ts` | Bound raster processing, derive vector paths, identify candidate regions and possible arrows. |
| Review | `ImageSketchReview.tsx` and `ImageSketchPreview.tsx` | Compare original and trace, focus selection, edit names and links, include or exclude regions. |
| Projection | `imageSketch.ts` | Resolve one review plan into native sketch nodes, links and groups. |
| Commit | `canvasAuthoringTurn.ts` and `canvasSketchPrompt.ts` | Validate and commit the existing document as one undoable Canvas turn. Create sketch uses the existing workspace file owner. |
| OCR | Existing `lib/ocr` | Optional local recognition with bounded runtime and coordinate preservation. |

### Flows

| Flow | Applicability |
|---|---|
| User journey | Select input, review, correct, create or apply. V1–V5. |
| Workflow | Decode and trace, review, validate, commit. Cancel aborts pending work. |
| Data flow | Raster pixels become bounded paths and region indices. The saved document contains native graph data. |
| Orchestration / harness | No agent loop is required. Optional OCR runs on explicit request with cancellation and a time bound. |
| Runtime topology | Browser local tracing and review. URL import uses the existing fetch path when required. No new hosted service. |

**Diagram ITS-1** · Class: Data flow · Notation: flowchart LR · Version: 1.0.0
**Caption** The reviewed plan is the single source for the committed drawing.

```mermaid
flowchart LR
  Input["Image input"]
  Trace["Trace regions"]
  Review["Review choices"]
  Commit["Canvas commit"]
  Input -->|"bounded raster"| Trace
  Trace -->|"regions and arrows"| Review
  Review -->|"validated plan"| Commit
```

| Diagram | Element | Owner |
|---|---|---|
| ITS-1 | Input | Existing import handlers |
| ITS-1 | Trace | Image trace |
| ITS-1 | Review | Review dialog and plan |
| ITS-1 | Commit | Canvas authoring turn |

The diagram is a documentation view. Its structural projection is checked by the guideline's diagram render checker. Runtime Canvas evidence is recorded separately below.

### Data and failure handling

Input is limited by the existing raster validator to 12 MB and 50 megapixels. The trace scales to at most 2,000 pixels on a side and 2.35 million pixels. Region and path budgets stop complex inputs with a crop-and-retry message. Review retains stable region indices. A missing endpoint suspends the link and preserves arrow ink. A live connector replaces its source ink. Existing documents are checked for changes before committing. URL retrieval follows the existing import transport. The original image remains in memory during review and is not embedded in the output.

### Quality and deployment

The review uses native dialog controls, theme tokens and a narrow-screen layout. It exposes selection through a list for keyboard use. Tracing has a 30-second cancellation bound. OCR can require engine or language downloads. Fully offline cold start and OCR depend on available local assets and have not been demonstrated. No paid provider or additional dependency is required for tracing. The review loads on demand. The increment targets at most 15 changed runtime modules and chunks below 500 kB. Bundle size requires a production build measurement.

| Boundary | From | To | State | Recovery |
|---|---|---|---|---|
| Source promotion | Authoring | Mirror | closed | Preserve the worktree and revert scoped changes if checks fail. |
| Deployment | Mirror | Delivery | closed | Existing release owner and rollback receipt required. |

## ADR

### ADR-1 — Native tracing and review

Use the existing sketch representation and Canvas authoring owner. External examples informed the comparison, selection and connected-canvas interactions. No external code, assets, runtime, service or package is included.

| Alternative | Decision |
|---|---|
| Recreate every item manually | Retain as fallback when tracing is unsuitable. It requires more author actions. |
| Embed a raster only | Decline for the main workflow because the shapes cannot be edited individually. |
| Adopt an external canvas or hosted converter | Decline because it adds a separate owner or service dependency. |
| Extend native tracing | Select for bounded local operation and existing document interoperability. |

The tradeoff is that connected strokes and text may merge or fragment. Arrow direction is heuristic. Review and manual correction are required. Revisit if measured correction time exceeds manual recreation time.

### Reference implementation — inspiration only

The [tldraw repository](https://github.com/tldraw/tldraw) and [Story Generator canvas](https://computer.tldraw.com/t/m6rf2ckVFbRc7r7yZt9oGM) illustrate spatial grouping, connected steps and inspection of a larger workflow. The shared canvas was viewed in a browser. The native implementation uses its own trace, controls and graph format.

## MVP

### Evidence and limits

| Check | Result | Surface |
|---|---|---|
| Image-to-sketch unit suite | Five tests passed | `canvas/src/__tests__/imageToSketch.test.ts` |
| Desktop image review | 248 regions and 15 candidate links on `ai-evals.png` | Local browser at 1237 × 900 |
| Connector correction | Reversed link rendered as a live edge. Exclusion suspended the link. | Local browser review and Canvas |
| Mobile review | Zero horizontal dialog overflow | Local browser at 360 × 780 |
| URL and undo | Controlled same-origin image URL opened review. Canvas application and undo restored the prior sketch count. | Local browser |
| OCR | Optional integration uses the existing browser engine. Cold asset availability and accuracy remain unverified. | Next check on a device with the required assets |

The sample contains small lettering and intersecting borders. Some letters become separate regions and some frames merge. The trace preserves visual strokes where possible. A candidate link is not a verified reading of the diagram. Check names, arrows and groups before using the result.

### Demo

| Beat | Time target | Action |
|---|---|---|
| Hook | 10 s | Open the sample diagram. |
| Probe | 15 s | Compare original and trace. |
| Reveal | 15 s | Reverse an arrow and inspect the link for V2. |
| Create | 15 s | Save the sketch and select a region. |
| Close | 5 s | Show the editable document. |

### Roadmap

| Increment | Reuse | Exit and stop condition |
|---|---|---|
| Local review | Existing Canvas and OCR owners | V1–V5 pass locally. Stop if a projection has dangling endpoints or loses the destination. |
| Measured usability | Same review | Compare correction time with manual tracing on representative diagrams. Revisit if median time is no better. |
| Further recognition | Existing OCR and graph owners | Won't this increment. Revisit when measured errors identify a specific improvement. |

The active implementation budget is 25 minutes for the scoped sprint, with $0 provider spend and a 500 kB per-chunk ceiling. Record actual build size and elapsed work in the lane receipt. External delivery waits on the release owner.

## GTM

The initial payer hypothesis is a team that regularly converts process diagrams into editable documentation. Start with existing Canvas users. Offer a guided trial using their own diagrams and compare the completed task time with their current method. Price and willingness to pay are unknown. No collected revenue or repeat demand is established.

| Stream | Rank | Mechanism | Demand |
|---|---|---|---|
| Existing user trial | 1 | Manual trial and feedback | Unvalidated |
| Team subscription | 2 | Existing subscription path if available | Unvalidated |

Continue if at least three of five trial users complete a useful conversion and report time saved. Pivot the interaction if fewer than three do so. Validate willingness to pay through a separately authorized offer and record actual collection independently. Market size, support cost and conversion remain unknown.

## Coverage

| Domain | Decision | Source and next check |
|---|---|---|
| C01 | covered | PRD pain hypothesis, interview users |
| C02 | deferred | GTM segment sizing unknown, research before market claims |
| C03 | covered | ADR alternatives and GTM offer hypothesis, test willingness to pay |
| C04 | covered | PRD journey and V1–V5, review browser results |
| C05 | covered | TAD owners and data flow, check projection |
| C06 | covered | TAD limits and OCR gaps, test cold assets |
| C07 | covered | ADR-1, revisit on poor correction time |
| C08 | covered | MVP local checks, rerun on source change |
| C09 | covered | GTM trial and retention unknown, run trial |
| C10 | deferred | Support capacity unknown, measure in trial |
| C11 | deferred | Commercial obligations need owner review before an offer |
| C12 | deferred | Unit economics and cash timing unknown, model after trial |
| C13 | not-applicable | No funding decision in this increment, review at offer planning |
| C14 | covered | TAD boundaries and local checks, release owner reviews separately |
| C15 | deferred | No audience projections needed for local verification, review before fundraising |
| C16 | covered | GTM trial threshold, record results in successor |

Coverage is 16/16 dispositioned and 10/15 applicable covered, with five deferred and one not applicable. Each deferred item remains with the product function until its stated check.

## Planning record

| PRD-TAD-ADR-MVP-GTM | CID | RAO | Updated Date |
|---|---|---|---|
| `agentic-image-to-sketch@1.0.0` | C: Diagram authors need editable drawings · I: Reduce manual recreation · D: Extend the existing Canvas image review | R: Canvas authoring · A: Canvas authoring projects reviewed regions · O: Editable drawing · check: V1–V5 | 2026-12-28 |
