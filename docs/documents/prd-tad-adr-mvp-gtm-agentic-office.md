---
title: "Reference implementation: Agentic Office product plan"
doc_type: "PRD-TAD-ADR-MVP-GTM"
version: "0.1.0"
revision: "0.1.0"
date: "2027-01-01"
lang: "en-US"
frontmatter_contract: "required"
owner: "Agentic Office product function"
continuity_id: "AGENTIC-OFFICE-001"
prd_revision: "0.1.0"
tad_revision: "0.1.0"
adr_revision: "0.1.0"
mvp_revision: "0.1.0"
gtm_revision: "0.1.0"
local_rung: "dev-proven"
delivered_rung: "undocumented"
lane: "authoring"
universal_scope: false
worktree_id: "device-cba000d3779d--agentic-office-plan"
agent_id: "claude"
runtime_readiness_policy: "fail-closed"
lifecycle_status: "proposed"
load_policy: "on-demand"
guideline_revision: "2.7.0"
guideline_source: "https://github.com/huijoohwee/huijoohwee.github.io/blob/61e52bec2e72dfa0d4c1ed4451ae3406ac1f450a/guidelines/prd-tad-adr-mvp-gtm-guidelines.md"
source_docs:
  - "agentic-graph@b53343caa7b4d145ef347bdf49c419c4389f60bc:docs/documents/agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md"
  - "agentic-graph@b53343caa7b4d145ef347bdf49c419c4389f60bc:docs/documents/agentic-graph-docs-sheets-slides-runtime-readiness.md"
  - "huijoohwee.github.io@61e52bec2e72dfa0d4c1ed4451ae3406ac1f450a:docs/documents/prd-tad-adr-mvp-gtm-agentic-sheets.md"
  - "agentic-base@324d71c0b7e853663349998a0aeea0c232144d50:prd-tad-adr-mvp-gtm-agentic-base.md"
---

# Reference implementation: Agentic Office

**Agentic Office** is the product name for documents, slides, sheets and records that people write in plain files and exchange as Word, PowerPoint and Excel files. It is a name for work that three repositories already own. It is not a new repository, package or service.

**Status.** The file work is built and passes local checks. This plan has deployed nothing. No buyer has been interviewed, no price tested and no payment collected. The name has not been cleared for public use.

**Next decision.** Clear the name, then watch five people finish the [demo](#reference-implementation--mvp) with a file of their own. Stop or narrow the plan if fewer than three finish without help.

## Reference implementation — scope and ownership

This plan owns the product name, the joint outcome across the three repositories, the demo and the path to a first payment. Each part keeps its own plan, and a detail that appears there is linked here, not repeated.

| Part | Owner | Owning plan |
|---|---|---|
| Word and PowerPoint engines, Excel reading and writing, publishing to an online account | `agentic-graph` | [Docs/Sheets/Slides Export](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md) |
| Workbooks, formulas, and documents and slides beside a workbook | `agentic-sheets` | [Agentic Sheets](https://github.com/huijoohwee/huijoohwee.github.io/blob/main/docs/documents/prd-tad-adr-mvp-gtm-agentic-sheets.md) |
| Typed records and their table, board and calendar views | `agentic-base` | [agentic-base](https://github.com/huijoohwee/agentic-base/blob/main/prd-tad-adr-mvp-gtm-agentic-base.md) |
| Name, joint outcome, demo, offer | this plan, `AGENTIC-OFFICE-001` | this document |

## Reference implementation — PRD

### Problem, users and journey

People who keep their work in plain, versioned files still have to send Word, PowerPoint and Excel files to others. Rebuilding the same content by hand takes time, and the copy drifts from its source.

| Role | Job | Evidence |
|---|---|---|
| User: solo founder or small team | Write once, send a file the other side can open and edit, and take their changes back | `unvalidated`: no interview or measured task yet |
| Buyer | Likely the same person; whether they would pay is unknown | `unvalidated` |
| Beneficiary: client, investor, accountant | Receive a normal office file and need no new account | `unvalidated` |
| Operator: maintainer | Change one engine and have every app follow | Problem observed: a second slide builder lost tables and could show private notes ([ADR-1 amendment](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#architectural-decisions)) |

**Diagram OFF-J1** · Class: Journey stage map · Notation: `flowchart LR` · Surface: Markdown viewer and graph canvas · Version: 1
**Caption**: One person goes from an open demo to a returned, reviewed file without leaving the browser until they send it.

```mermaid
flowchart LR
  Open["Open a demo or file<br/>Actor · Stage"]
  Edit["Edit in the browser<br/>Actor · Stage"]
  Save["Save an office file<br/>Producer · Stage"]
  Send["Send and get it back<br/>Actor · Stage"]
  Review["Review the changes<br/>Consumer · Stage"]
  Open -->|"read · local"| Edit
  Edit -->|"export · local"| Save
  Save -->|"file · by hand"| Send
  Send -->|"import · local"| Review
```

| Node | What the person does | What they get | If it fails |
|---|---|---|---|
| `Open` | Opens a demo from Source Files, or imports a file | Editable content | An unsupported or oversized file is refused with a reason |
| `Edit` | Changes text, slides or tables | The source file changes | Undo; the source keeps its history |
| `Save` | Chooses Word, PowerPoint or Excel | A file on their computer | Findings name what the file does not carry |
| `Send` | Sends it their usual way | A reply with an edited file | Outside this product |
| `Review` | Imports the reply and accepts or rejects changes | One reviewed source | The reply stays as sent |

### Requirements and completion conditions

**Story.** As a solo founder, I want to write a document, deck or workbook once, so that I can send a normal office file and bring the changes back without rebuilding anything.

| ID | Priority | Criterion | VCC: end state, check, constraint |
|---|---|---|---|
| R1 | Must | Given the workspace, when a person opens the Word, PowerPoint or Excel demo, then it opens from Source Files and saves in its format | V1: all three demos save with zero findings; `office.demos.sourceFilesThatSave`; the demos stay ordinary source files |
| R2 | Must | Given a Word file with tracked changes and comments, when it is opened and saved, then both survive | V2: every `document-*` test passes; content the engine does not know stays in the opened file |
| R3 | Must | Given slides in Markdown, when they are saved, then PowerPoint gets editable text, tables and charts, and the screen shows the same layout | V3: every `presentation-*` test and `office.presentation.*` case passes; private notes never appear on a slide |
| R4 | Must | Given an Excel file, when it is opened, then its sheets become editable tables, and each table saves as one sheet | V4: every `markdown-office-*` test and `office.import.excelTables` passes; amounts stay numbers |
| R5 | Must | Given two apps that handle the same format, when either reads or writes it, then both use one engine | V5: the `document-owner` and `presentation-owner` tests and the Sheets document and presentation tests pass; a changed copy fails its digest |
| R6 | Must | Given a saved file, when it opens in the desktop app it was made for, then there is no repair prompt | V6: Word, PowerPoint and Excel each open their demo file, and save it again, with no repair prompt; recorded by app version |
| R7 | Must | Given no connection, when a person repeats R1, then it still works after the first visit | V7: the demo walkthrough passes with the network off, on a desktop and a phone browser |
| R8 | Should | Given a worksheet range, when a person makes it a table, then they see it as a table, board or calendar | V8: the Base workbook tests pass against the pinned Sheets release; Base stays the only owner of the views |
| R9 | Could | Given a connected account, when a person publishes, then the same online file is updated | Owned by the [export plan](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#acceptance-criteria-and-current-proof-state), AC1–AC5; live use is unproven |

**Won't (this increment).** Live co-editing, a hosted file store, a new umbrella app or repository, macros, and full coverage of every office feature. Each needs observed demand before it returns to this table.

### Pain to feature

| Pain | Hook | Break | Fix | Close | Smallest change |
|---|---|---|---|---|---|
| P1: others need office files (R1–R4, R6) | "Send this as Word" | Copying into another app loses structure | Save and open the three formats from the source | The other side edits a normal file | Reuse the built engines; only the desktop checks are new |
| P2: changes come back in a file (R2) | "They edited my copy" | Edits are found by eye and retyped | Import with tracked changes and a review bar | One reviewed source | Reuse |
| P3: two copies of one engine drift (R5) | "It looked right in the other app" | Each app builds files its own way | One engine, pinned by revision and digest | A fix reaches every app | Reuse |
| P4: work stops without a connection (R7) | "I'm on a train" | Online editors wait for a network | Local files and local conversion | The task finishes offline | Reuse; the walkthrough is new |

P1 ranks first because it is closest to a payer and its fix is built. This order reflects closeness to built work, not validated demand.

### Success measures

| Measure | Baseline | Target | How it is observed |
|---|---|---|---|
| Time to value, steps | Estimate: 4 (open the app, open a demo, choose Export, choose the format) | At most 5 | Walkthrough in a clean browser profile |
| Time to value, elapsed | Not measured | At most 3 minutes | Timed first run |
| Finish with their own file | Not measured | 3 of 5 people, no help | Observed sessions within 14 days of the first |
| Repair prompts (V6) | Word and PowerPoint: none on opening; Excel: not checked | 0 in all three, opening and saving | Recorded desktop check |
| Token cost per month | $0: saving and opening call no model | $0 | Source review of the export path |
| Monthly TCO | $0 for local use | $0 | [TCO table](#adr-2-one-engine-per-format-no-umbrella-repository) |
| ROI score | Not computed: reach is unknown | Set after the five sessions | `(impact × reach) / (build + TCO + token cost)` |
| Readiness, local / delivered | `dev-proven` / `undocumented` | `runtime-ready` / `undocumented` | V1–V7 |

## Reference implementation — TAD

### Topology

**Diagram OFF-T1** · Class: Runtime topology · Notation: `flowchart TB` · Surface: Markdown viewer and graph canvas · Version: 1
**Caption**: Everything needed to open, edit and save runs on the person's device; engines reach the other apps as pinned files.

```mermaid
flowchart TB
  subgraph device["Person's device · local"]
    Graph["Graph workspace<br/>Producer · App"]
    Sheets["Sheets workbook<br/>Producer · App"]
    Views["Base record views<br/>Consumer · Library"]
    Files["Source and office files<br/>Store · Files"]
  end
  subgraph source["Source repositories · build time"]
    Engines["Word, PowerPoint and Excel engines<br/>Router · Library"]
  end
  Engines -->|"import · build"| Graph
  Engines -->|"Word and PowerPoint file · build"| Sheets
  Views -->|"pinned file · sync call"| Sheets
  Graph -->|"read and write · local"| Files
  Sheets -->|"read and write · local"| Files
```

Solid lines are calls or build inputs. This diagram makes no readiness claim.

| Node | Component and source | Decision | Data residency | Local / delivered |
|---|---|---|---|---|
| `Engines` | `grph-shared/src/document/`, `grph-shared/src/presentation/`, `grph-shared/src/office/` in `agentic-graph` | Reuse | None; they hold no data | `dev-proven` / `undocumented` |
| `Graph` | Markdown workspace: Viewer, Presentation view, export menu and file import in `agentic-graph` | Reuse | This device | `dev-proven` / `undocumented` |
| `Sheets` | `sheets/document.mjs`, `sheets/presentation.mjs`, `sheets/exchange.mjs` in `agentic-sheets` | Reuse | This device, in browser storage | `dev-proven` / `undocumented` |
| `Views` | Shared data views in `agentic-base`, pinned by `design/base-views/pin.json` in `agentic-sheets` | Reuse | Supplied by the app | `dev-proven` / `undocumented` |
| `Files` | The person's own source and office files | Reuse; no new store | This device | `dev-proven` / `undocumented` |

Excel has two readers and writers on purpose. Graph turns sheets into Markdown tables and keeps formula results. Sheets keeps formulas and calculates. Combining them would put a calculation engine into a document viewer.

### Data flow

**Diagram OFF-D1** · Class: Data flow · Notation: `flowchart LR` · Surface: Markdown viewer and graph canvas · Version: 1
**Caption**: A file is checked before it becomes source, and the source is never changed by saving a copy.

```mermaid
flowchart LR
  OfficeIn["Office file<br/>Producer · File"]
  Check["Size and package check<br/>Gateway · Function"]
  Source["Markdown source<br/>Store · File"]
  Layout["Layout model<br/>Router · Function"]
  OfficeOut["Saved file and findings<br/>Consumer · File"]
  OfficeIn -->|"bytes · local"| Check
  Check -->|"text and changes · sync"| Source
  Source -->|"read only · sync"| Layout
  Layout -->|"bytes · sync"| OfficeOut
```

| Node | Input to output | Persistence | Failure |
|---|---|---|---|
| `OfficeIn` | A `.docx`, `.pptx` or `.xlsx` file | The person's copy is untouched | — |
| `Check` | Bytes to a readable package | None | Refused with a reason; nothing is written |
| `Source` | Text, tables, slides and changes | The workspace file | Undo and file history |
| `Layout` | Source to pages, slides or sheets | None | A finding names anything left out |
| `OfficeOut` | Layout to one file | The person's download folder | An error is shown; not tested across the joint demo |

### Flow coverage

| Flow type | Decision |
|---|---|
| User journey | OFF-J1 |
| Workflow | Not applicable as a separate view: one person acts, and OFF-J1 carries the steps and failures |
| Data flow | OFF-D1 |
| Orchestration and harness | Not applicable: opening, saving and reviewing call no model. An AI feature added later needs a harness contract, a token budget and a loop limit first |
| Topology | OFF-T1 |

### Interfaces and release order

| Interface | Contract | Who enforces it |
|---|---|---|
| Engine to Sheets | One file per engine with no imports, pinned in `design/graph-document.pin.json` and `design/graph-slides.pin.json` by revision and SHA-256 | Sheets tests |
| Sheets to Base | Pinned Sheets release in `sheets/owner.json` | Base build and tests |
| Sheets to Graph | Pinned Sheets release in `scripts/agentic-sheets-source.json` | Graph release checks |
| Commands and tools | This plan adds no `/`, `#`, `@` or tool route; `export.publish` stays in Graph's register | Graph |

Release order is engine in Graph, then Sheets, then Base, then Graph's pin of Sheets. A failed step stops the later ones. To recover, move the affected pin back to its previous revision.

**Agent-platform readiness.** The status, discovery and gateway dimensions are out of scope for this plan. It makes no "agent-ready" claim.

**Appearance.** This plan changes no appearance. Tokens, icons, controls and settings stay with the shared design system and each app's own plan.

### Quality attributes

| Attribute | Requirement | Check or gap |
|---|---|---|
| Privacy | Opening and saving send no file content anywhere | Source review; V7 adds a network-off run |
| Safety | Files with macros are refused; package size is bounded | Engine tests; limits stay with the export plan |
| Honesty | A saved file reports what it does not carry | V1 requires zero findings for the demos |
| Accessibility | Keyboard use, visible focus, 200% zoom and touch | Gap: not checked across the joint demo |
| Reach | Current desktop and phone browsers, offline after the first visit | Gap: V7 is open |

### Lanes and deploy boundaries

| Boundary | From → to | Evidence | Operator instruction | Rollback | State |
|---|---|---|---|---|---|
| B1 | Authoring → mirror | Graph's release checks at an exact revision | `none` | Previous mirror revision, by its owner's workflow | `closed` |
| B2 | Mirror → delivery | Live readback by the release owner | `none` | Previous live release, by its owner's workflow | `closed` |

Merging source opens neither boundary.

## Reference implementation — ADRs

### ADR-1: Agentic Office is a product name only

**Status**: Accepted for source documents; public use waits for clearance · **Date**: 2027-01-01

**Context.** Three repositories and three demos needed one name that says what they are for.

**Decision.** Use "Agentic Office" in READMEs, demos and this plan. Keep every repository, package and route name.

| Alternative | Why not |
|---|---|
| Agentic Workspace | "Workspace" already names several things in Graph |
| Agentic Suite | Does not say what is in it |
| Agentic Docs | Leaves out sheets and records; kept as the fallback |
| Rename the repositories | Breaks pinned links, and each repository does more than office work |
| No joint name | Free, but each README describes the same product differently |

**Consequences.** People recognise the scope at once. "Office" is also closely tied to another company's brand, so a conflict is possible. **Gap:** no trademark or domain search has been done. **Recovery:** the name is plain text in READMEs, demo titles and this plan, so replacing it changes no code. **Revisit** when the search is complete or an objection arrives. **TCO:** $0; any paid search or filing needs its own approval.

### ADR-2: One engine per format, no umbrella repository

**Status**: Accepted · **Date**: 2027-01-01

**Context.** Two apps read and write the same formats. A package dependency would be circular, because Graph depends on Base and Base embeds Sheets.

**Decision.** Keep the engine choice made in [ADR-4 of the export plan](agentic-graph-docs-sheets-slides-prd-tad-adr-mvp-gtm.md#architectural-decisions). Add no umbrella repository, store or service for the joint product.

| Dimension | Chosen: local engines | FOSS alternative: self-hosted office server | FOSS alternative: managed office server |
|---|---|---|---|
| Infrastructure, 12 months | $0; runs on the device | Unpriced; needs an always-on server | Unpriced; per-use or per-seat |
| Egress and tokens | $0 | Egress unpriced; tokens $0 | Egress unpriced; tokens $0 |
| Operations | Keep pins current | Patching, backup and failover | Near zero |
| Works offline | Designed to; V7 open | No | No |
| Coverage of office features | Partial, with findings | Broader | Broader |

**Consequences.** Local use stays free and private, and one fix reaches every app. In return, uncommon features are left out, and an engine change must land in four steps. **Revisit** if three of the five observed people are blocked by a missing feature.

## Reference implementation — MVP

**Zero**: three separately described tools with working file engines and no evidence of demand. **One**: a person opens, edits and saves each of the three formats with their own file, without help, within the time target.

### Evidence register

All results are from the authoring lane on 2027-01-01. Graph checks ran at `b53343caa7b4d145ef347bdf49c419c4389f60bc`. Sheets and Base checks ran on content identical to `0f09abd182a93f58ab6f7f1f7f8bb78a7e4b968f` and `324d71c0b7e853663349998a0aeea0c232144d50`.

| VCC | Check | Result | State |
|---|---|---|---|
| V1 | `npm -C canvas run test:ci:unit -- office.` | 5 of 5 cases passed | Satisfied |
| V2 | `node --test grph-shared/__tests__/document-*.test.mjs` | 27 of 27 passed | Satisfied |
| V3 | `node --test grph-shared/__tests__/presentation-*.test.mjs`, and V1's run | 90 of 90 passed | Satisfied |
| V4 | `node --test grph-shared/__tests__/markdown-office-*.test.mjs`, and V1's run | 11 of 11 passed | Satisfied |
| V5 | V2 and V3's runs; in Sheets, `node --test test/document.test.mjs test/presentation.test.mjs test/office-parity.test.mjs` | 24 of 24 passed in Sheets | Satisfied |
| V6 | Open and save each demo file in its desktop app | PowerPoint opened generated files with no repair prompt ([record](agentic-graph-docs-sheets-slides-runtime-readiness.md#readiness-matrix)). Word did too in an earlier view-only check that has no record in a repository. Saving from either is unproven, and Excel is unchecked | Open |
| V7 | Walkthrough with the network off, desktop and phone | Not run | Open |
| V8 | In Base, `node --test test/sheets.test.mjs` | 10 of 10 passed | Satisfied |

V6 and V7 are open, so the local rung stays `dev-proven`. These are automated checks of files and source. They do not show that a person can complete the task.

### Demo skeleton

| Beat | Seconds | What happens |
|---|---:|---|
| Hook | 15 | "My client wants this in Word, the board wants slides and my accountant wants Excel." |
| Probe | 20 | Open the Word demo from Source Files and show the tracked change |
| Reveal | 60 | Save all three demos and open each file: V1, and V6 once it passes |
| Change and return | 50 | Accept the change, move one slide, save again |
| Close | 15 | One source, three normal files, nothing uploaded |
| **Total** | **160** | Limit: 180 |

Until V6 passes, show the Excel file in Agentic Sheets and do not claim that it opens in Excel.

**Experience rubric.** The domain object is the exchanged office file. All four criteria are `unassessed`; the blocker is the missing observed sessions.

### Roadmap

This is the only roadmap for the joint product. The three repositories keep their own.

| Phase and outcome | Pain and rank | Reuse, new work, owner | Starts after; done when | Limits | Stop or recover |
|---|---|---|---|---|---|
| 1. Name cleared | Needed before public use | This plan; a search record; product function | Now; the search result is recorded in ADR-1 | $0; 2 hours of active time | Conflict: switch to the fallback name |
| 2. Files proven in desktop apps | P1, rank 1 | Existing demos; desktop check; Graph engine owner | Now; V6 is satisfied | $0; 2 hours | A repair prompt: fix the engine before any pilot |
| 3. Works offline on a phone | P4 | Existing apps; walkthrough; Graph and Sheets owners | Phase 2; V7 is satisfied | $0; 4 hours | A blocker: state the limit and narrow the claim |
| 4. Five observed sessions | P1 and P2 | Demo skeleton; session notes; product function | Phases 2 and 3; H1 is decided | $0; 14 days | Fewer than 3 finish: narrow to one format |
| 5. First paid pilot | Willingness to pay | The chosen stream; one offer; product function | Phase 4; a payment is collected | $0 spend; 30 days | No payment: stop selling and review H2 |

Times are estimates of active work, not dates.

## Reference implementation — GTM

| Order | Stream | Segment exists now | Mechanism | Demand | Collected |
|---:|---|---|---|---|---|
| 1 | Paid setup: move one client's recurring report, deck or workbook into the product | Not confirmed | Product `mechanism-proven` locally; no payment path in this plan | Not validated | None |
| 2 | Supported engine for developers who need local office files | Not confirmed | Not proven; Graph has no published licence | Not validated | None |
| 3 | Hosted team plan | No | Not built | Not validated | None |

Setup ranks first because it needs no hosting, licence change or new code. Local use stays free, and no price is proposed until the sessions show what people value.

| ID | Type | Falsifiable statement | Impact / uncertainty | Evidence | Next experiment |
|---|---|---|---|---|---|
| H1 | problem | At least 3 of 5 solo founders will save a file of their own, unaided, within 3 minutes, because of P1 | high / high | `unvalidated` | Phase 4 sessions |
| H2 | payer | At least 1 of those 5 will pay for a setup within 30 days of an offer, because of P1 and P2 | high / high | `unvalidated` | Phase 5 offer |

**Channel.** Direct invitation to people already known to exchange office files. Sending invitations, publishing the name and charging anyone each need the operator's approval first.

**Learn loop.** Results from H1 and H2 go into the next revision of this plan. Until then, no market size, revenue or savings figure is claimed.

## Reference implementation — coverage and open items

**Join**: `AGENTIC-OFFICE-001@0.1.0` · **As of**: 2027-01-01 · **Owner**: Agentic Office product function

| ID | Decision | Where | Evidence or gap | Next check |
|---|---|---|---|---|
| C01 | covered | PRD, problem and users | Pain is labelled `unvalidated` | Phase 4 |
| C02 | deferred | GTM | No market sizing; depends on a confirmed segment; GTM owner | After H1 |
| C03 | covered | ADR-1, ADR-2, GTM | Alternatives stated; no price | After H1 |
| C04 | covered | PRD, requirements | V6 and V7 open | Phases 2 and 3 |
| C05 | covered | TAD | Pins and owners stated | Each engine release |
| C06 | covered | TAD, quality attributes | Accessibility not checked | Phase 3 |
| C07 | covered | ADRs | Name clearance missing | Phase 1 |
| C08 | covered | MVP | Six of eight conditions satisfied | Phases 2 and 3 |
| C09 | deferred | GTM | Channel named only; depends on H1; GTM owner | After H1 |
| C10 | deferred | TAD | Support and incident process depend on a first user; operations owner | Before Phase 5 |
| C11 | deferred | ADR-1, GTM | Trademark review and Graph's licence are undecided; operator | Phase 1; before stream 2 |
| C12 | deferred | PRD, success measures | Local cost is $0; unit economics depend on a price; finance owner | After H2 |
| C13 | not-applicable | — | No funding is sought for a $0 plan; reviewer: operator | If paid spend is proposed |
| C14 | covered | TAD, release order and boundaries | Time and token cost of this work is not recorded | Next change |
| C15 | not-applicable | — | No deck, business plan or model has been requested; reviewer: operator | On request |
| C16 | covered | Roadmap, GTM | Thresholds stated; no result yet | Phase 4 |

**Coverage**: 16/16 dispositioned; 9/14 applicable domains covered; 5 deferred; 2 not applicable. Coverage is not readiness.

| Open item | Severity | Owner | Closes when |
|---|---|---|---|
| Name not cleared for public use | major | Operator | Phase 1 |
| Excel never opened the demo file; no desktop app has been checked for saving | major | Graph engine owner | V6 |
| Offline and phone walkthrough not run; time to value unmeasured | major | Graph and Sheets owners | V7 |
| Accessibility not checked across the joint demo | major | Graph and Sheets owners | Phase 3 |
| ROI score not computed | major | Product function | Phase 4 |
| Graph has no published licence | major | Operator | Before stream 2 |

No full-guideline conformance score is claimed. This revision has had no independent review.

### Planning record

#### 2027-01-01

| PRD-TAD-ADR-MVP-GTM | CID | RAO | Updated Date |
|---|---|---|---|
| `AGENTIC-OFFICE-001@0.1.0` | C: three repositories and three demos share one unnamed outcome at the revisions in `source_docs` · I: give the joint product one plan without moving its parts · D: Record the name, scope, evidence, gaps and next phases in one plan and link each part to its owner | R: Technical Writer · A: plan joins the three owners · O: one product plan with sixteen coverage decisions · check: `node --test scripts/__tests__/planning-naming.test.mjs` and `node scripts/check-hygiene-compliance.mjs --base=origin/main` | 2027-01-01 |
