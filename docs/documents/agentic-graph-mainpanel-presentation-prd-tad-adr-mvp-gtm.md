---
title: "MainPanel shared presentation — PRD-TAD-ADR-MVP-GTM"
doc_type: "PRD-TAD-ADR-MVP-GTM"
doc_id: "AG-MAINPANEL-PRESENTATION-001"
version: "1.18.7"
status: "Accepted and implemented"
date: "2026-10-05"
authors: ["airvio"]
owner: "Product maintainers"
schema: "agentic-os-computing-flow/v1"
lang: "en-US"
frontmatter_contract: "required"
tags: ["mainpanel", "accessibility", "typography"]
continuity_id: "AG-MAINPANEL-PRESENTATION-001"
prd_revision: "1.18.7"
tad_revision: "1.18.7"
adr_revision: "1.18.7"
mvp_revision: "1.18.7"
gtm_revision: "1.18.7"
---

# MainPanel shared presentation

## PRD

Operators need consistent, inspectable controls when moving between MainPanel tabs. All 13 active tabs inherit the same configurable panel typography. Configuration and status fields reuse Collaboration's Key / Type / Value rows and section layout. Tables, file trees and media keep their content semantics. Repeated actions use named icon buttons, with the catalog exposed in MainPanel Help. Explicit simulation confirmation retains its wording so users can identify the effect before activation.

Keys explain the responsible role, action and observable outcome. Value help uses source-owned defaults and bounds, with expansion/contraction notes for numeric controls. Runtime observations use an explicit non-default marker rather than presenting the current value as a factory default. No new service or paid dependency.

## TAD

MainPanel and its body inherit the shared typography, density, KTV field rows,
RAO help, named IconButton controls and Help registry. Tables, file trees and media
retain their native semantics. Tab bodies remain lazy; source owners retain effects. The Design System shared-ui profile owns the field tracks, stacking breakpoint and default field-panel width. Its v0.6.0 generated menu/control utility also owns 28px desktop/48px touch dropdown, textbox and menu-option geometry, padding, radius and focus dimensions. SemanticSelect and option parsing are contract-only adapters to the Base menu owner; toolbar/field menus share its surface, selection/hover, keyboard/typeahead and one-open coordination. PanelTextInput retains the common control geometry; Base native fields share its opt-in scope, with labels, validation, values and keyboard/menu events preserved. The existing headless KTV row and header provide the same inline-size container, so a constrained panel uses the profile fallback on any viewport. Existing FloatingPanel geometry preserves custom width ratios and safe-area clamping. Complete key names remain in the existing hover/focus help; value metadata, handlers and state stay source-owned. Base and Commerce retain exact offline projection pins. Validation is scoped to field layout, help, geometry, native checks and live desktop/narrow Dev; rollback restores the prior pin and source commit, with no data migration or Production claim. The artifact builder resolves Base from the locked workspace installation and keeps normalized provenance paths. This control increment is capped at 24 existing Graph files and 50 KB authored delta; portable chunks stay below 500000 bytes.

MainPanel, FloatingPanel and BottomPanel share one bounded, transient panel order.
Pointer-down capture and focus capture promote the selected panel without cancelling
child controls, drag, pin, keyboard or scrolling. Layers remain below anchor menus and
toasts. The MainPanel body portal, FloatingPanel root and BottomPanel viewport root
apply that same order; nested visual content cannot establish a competing priority.

Minimized panel chrome consumes the native toolbar's control height, compact padding,
surface height, border and island radius. MainPanel has one horizontally scrollable
header when minimized. Existing icon size, stroke and selected-state utilities apply
across all three panels. The shared icon owner renders selection and keyboard focus
as blue background/glyphs without borders or rings; keyboard focus deepens the blue wash.

## ADR

Reuse the native presentation owners and a bounded in-memory ordering helper. No
persistence schema, additional service, dependency or imported application surface.
The portable FloatingPanelShell accepts optional capture callbacks; its host owns
stack policy and it remains store-free. Expanded MainPanel typography remains configurable.

The field reference is `schema/agentic-rag/roles-actions-outcomes-schema.jsonld`
(schemaVersion 3.1.0) in huijoohwee.github.io; runtime field owners remain authoritative.

## MVP and verification

Current acceptance: select each of the three panels in alternating order, including
child buttons and keyboard focus; verify the selected panel wins overlap hit-testing.
Repeated activation must keep bounded layers and closing a panel releases its entry.
Compare minimized height and radius with Main Toolbar, preserve restore/pin/drag,
and check native icon geometry and selected backgrounds. Focused tests and local
browser evidence accompany the candidate; they do not prove protected integration
or Production. Budget: 14 changed files, 50 KB patch, no added dependencies.

Observed desktop evidence (1106 × 952): all three minimized panels and Main Toolbar
measure 38 px high, 8 px radius, 1 px border. Alternating pointer selection wins
overlap hit-testing; Tab/Shift-Tab focus raises its panel. Six focused stack tests,
TypeScript and three local browser-runtime tests pass. An additional toolbar-dock
source-pattern check fails on unchanged Canvas.tsx; mobile parity remains unverified.

Icon follow-up: live light/dark selected and keyboard-focus controls have no painted
border or outline. Shared appearance audit, TypeScript and browser-runtime checks pass.

## GTM and rollback

Consistent overlapping controls improve the existing free, offline editor. Revert
this panel-order/compact-chrome revision as a unit; no data migration is necessary.

## Spacing and typography follow-up

PRD: Remove excess whitespace between MainPanel sections and align workspace
settings with the existing Collaboration rows, including editable control text.

TAD/ADR: Shared KTV tokens own section spacing. Header and row density settings
remain the sole vertical padding owners; section margins, top padding and content
gaps no longer accumulate. Existing 36 px header targets remain available. Settings
workspace controls reuse MainPanelField, panel typography, named central icons and
source-owned preference handlers. The workspace-open action shares the selector
row. Selects grow within the shared value cell so their left edges align even when
an adjacent action is present. Numeric help reads conversion limits from its owner.
Code identifiers retain semantic monospace rendering.

MVP budget: at most 8 source modules / 30 KB changed; 20-minute implementation
window plus required validation. Actual change: 5 source modules plus this document,
no new packages or always-loaded feature entry points.

Verification: three focused cases pass, including preference changes, configured
font/size, keyboard collapse/expand and lazy-load ownership. Live Settings controls
and labels use 14 px panel text with identical grid columns. Collaboration headers
have zero extra section margin/padding/content gap while keeping their 36 px target.
At 390 × 844, Settings and its six workspace rows have matching client/scroll widths
(356 px) and stay within the viewport. Native affected validation binds the final
commit separately; local UI proof is not deployment proof.

GTM: Improve density and consistency within the existing product; no new tier,
telemetry collection or measured usability claim. Rollback is the presentation
commit revert; stored preferences require no migration.

## GTM

This improves the existing operator workflow without a new product or pricing tier.
Measure successful control discovery and fewer tab-specific explanations; no revenue
or usability lift is claimed without observation.

## Release and rollback

Publish the admitted candidate only after its required affected checks pass. The
review lane is a successor of the existing native-import mission. Revert this
presentation commit to restore prior layouts. Field values, imported files,
collaboration transport and storage are not migrated by this change.

## Cross-panel field alignment

PRD: MainPanel, FloatingPanel and BottomPanel configuration fields use the same
key/type/value columns, configured font and row density. A field does not change
presentation when its surface or an older caller API changes.

TAD: `KTV_FIELD_GRID_CLASS_NAME` owns the three responsive columns and 8 px column
gap. Shared rows, headers and labeled form fields consume it. The two-column,
icon-column and four-column grids are removed; existing layout inputs are
contract-only adapters. Slider/number pairs stay together in the value column.
The spacious value-row name also delegates to the single 4 px control gap.
`panelFieldDecorationClassName` prevents caller typography, spacing or grid
utilities from overriding field presentation while retaining color, borders,
visibility and placement. Panel text/select/textarea controls resolve font from
`usePanelTypography`; data-view line modes still own multiline behavior.

Range card and inline range APIs delegate to `PanelLabeledRangeField`, with native
label/input/output associations. `CollapsibleSubsection` delegates to the shared
section owner. Record inspector properties use the same rows and central icons.
BottomPanel and its shared transport controls now subscribe to panel typography;
legacy playback time/rate font sizes are removed at their CSS owner. Media rulers,
code editors, data tables and diagram geometry keep their content semantics.
The unused inspector-specific grid token, stylesheet and import are removed.

ADR: Consolidate existing owners without a new settings store, stylesheet overlay,
network dependency or renderer. Compatibility names contain no alternate layouts.
Enforce the contract with a source guard plus mounted interaction tests. Field
labels, input handlers, numeric limits, collapse behavior and lazy panel loading
remain governed by their existing feature owners.

MVP: 30 source modules / 80 KB change cap, no dependencies; implementation window
extended for source-contract migrations and live checks across three surfaces.
Regression checks cover every old row signature, all range aliases, conflicting
caller classes, live typography changes, accessible range labels, synchronized
value updates, header reuse, inspector fields and BottomPanel transport fonts.
The native affected receipt binds validation to the final commit. This is local
and pull-request verification; no production release is authorized.

Local verification: nine focused cases pass. Live MainPanel Settings and
Collaboration share the same desktop columns, 14 px field text and 8 px gaps;
FloatingPanel Renderer uses the same responsive contract. At 390 × 844, both
MainPanel and FloatingPanel rows measure 356 px client/scroll width without
overflow. BottomPanel playback time, rate and rate value inherit 14 px text.
The desktop viewport and Dashboard view were restored after verification.
Headless inspector validation passes all 11 tests after four panel modules import
icon helpers directly instead of loading the full UI/media export. Range fields
also use the shared row primitive directly, without a rich Markdown dependency.

GTM and rollback: Consistent controls reduce re-learning between panel surfaces.
Keep the free/offline local workflow. Revert this successor commit to restore the
previous presentation; workspace data and saved document content are unchanged.

## Application typography — dashboard reference

PRD: All application chrome uses the Markdown dashboard reference: system sans,
12/16 px supporting text, 14/20 px controls, 14/21 px prose, 16/24 px section
headings and 30/36 px dashboard titles. Keep semantic heading levels and code
monospace. Operators must not encounter another tiny-label or font-stack variant
when switching MainPanel, FloatingPanel, BottomPanel, Explorer or editor surfaces.

TAD/ADR: `grph-shared/src/ui/typography.ts` owns the text scale and reexports font
stacks from `fontStacks.js`, a build-independent ESM owner shared with headless tools.
The existing token generator emits CSS variables; Tailwind theme utilities,
`application-typography.css`, panel preferences, canvas measurement and exported
viewers consume them. Base typography and glyph alignment leave the global
stylesheet; touched pre-existing oversized modules retain or reduce their line
counts. The source hygiene gate runs before publication. Plain ESM `.js` matches the
shared package build contract; headless imports use a relative source path so
page-export dependency traversal retains the same font owner without a build.
Markdown heading pixel measurements derive from the same utility scale. Persisted
8–12 px arbitrary micro classes migrate idempotently to `text-xs`. Explicit other
user typography preferences remain supported. No new dependency, network font,
runtime stylesheet overlay, site-specific rule or eager feature loading is added.
Imported document CSS and world-space/media geometry remain source data; application
font defaults in those renderers still use the shared font owner.

The source guard traverses Canvas, grph-shared and gympgrph production TS/TSX/JS/MJS/CSS
and rejects arbitrary numeric text utilities, custom letter spacing, duplicated
font stacks and text sizes outside the shared scale, including inline CSS, SVG,
canvas labels and generated viewers. Export letter spacing uses the same rule. Generated typography is
checked against its source. Tests also parse exported SVG and check DOM/canvas
heading parity and migration of saved preferences. Existing typography integration
checks retain configurable fonts and nonlegacy sizes.

MVP: 300-module ceiling; the initial 200 KB edit estimate expanded to a 650 KB patch
budget after the traversal found long generated-viewer literals and 269 affected
consumers. New shared owner is under 100 lines and needs no separate loaded chunk.
Implementation and review are followed by live desktop/mobile measurements and the
native affected checks. Focused evidence is not a claim of every possible UI state.

GTM/rollback: This is a free, local/offline usability improvement. Publish the native
review candidate, retaining the running checkout for live review. Deployment and
protected integration need their own native authority. Revert the typography
revision as one unit so the shared owner, generated CSS and consumers stay paired.

Observed follow-up evidence: 11 focused cases cover source-only font imports without
a compiled package, actual SVG XML
parsing and the existing MainPanel/inspector/table/widget preference integrations.
Live dashboard retains 12/16, 14/21, 16/24 and 30/36 px reference roles. Twelve
MainPanel tabs inherit the system sans / 14 px baseline; populated tabs expose
12/14 px text with zero horizontal overflow. Mobile Settings at 390 × 844 stays
within x=17..373 and has zero horizontal content overflow. The offline lesson regression uses semantic folder disclosure buttons after the
Explorer selection/expansion split. The native affected
receipt remains the authority for the final committed source revision.

## Panel text role correction

PRD: Help, Settings and Workflow Manager must apply the reference roles to nested
content, including code examples, diagnostic identifiers, field names and hints.
Sharing a root font alone does not establish the intended text hierarchy.

TAD/ADR: Semantic `PanelCode` and `PanelCaption` reuse `usePanelTypography` and
override conflicting caller size classes. Help rows use the shared Canvas row
adapter; code forwards semantic attributes and no longer inherits field size.
Settings diagnostics and embed transport code use the same code owner. Graph
field names use the primary panel role; supporting IDs and field hints use the
caption role. Schema-editor typography resolves through the existing panel hook.
Remove direct fallback variants and Help's alternate line-height utility. Keep
explicit user typography preferences, field handlers and lazy loading.

MVP: 12-module / 60 KB cap; the 20-minute implementation window extended for live
verification and the native release checks. No new dependencies or network fonts.
Mounted regression checks cover semantic code/caption elements, rejected caller
overrides, live preference changes and Help attribute forwarding. Source guards
reject raw code in migrated consumers and direct schema-editor typography reads.

Observed local evidence: both focused panel cases, Canvas typecheck/runtime tests,
and source hygiene pass. Live Help code/captions and Settings diagnostic code use
12/16 px; field labels and controls use 14/20 px. Workflow Manager names use 14/20
px while their IDs and hints use 12/16 px. All three tab panels measure 864 px
client and scroll width. Keyboard tab activation and section expansion work.
This evidence covers the reported desktop states; native affected validation and
provider checks bind the committed candidate separately.

Affected validation also exposed an earlier stale token-export assertion that
rebuilt only the theme blocks. Its exact stylesheet comparison now includes the
typography generator, matching the production CLI composition without dropping
the theme, determinism, size-limit or byte-parity assertions.

GTM/rollback: Improve consistency in the existing free local workflow. No measured
usability or revenue claim. Revert this correction to restore the preceding role
assignments; no data or preference migration is introduced.

## Reference control height and overflow

PRD: Dashboard actions, the run inspection selector, metric group, search field,
and Geo actions share the reference control height. Long labels stay on one line
and use ellipsis inside their available width; semantic names remain complete.

TAD/ADR: The existing `--kg-control-height` token (28 px) owns height. Shared theme
control classes supply the single-line box, zero vertical padding, width bounds
and ellipsis. Mission overview, run inspection and Geo consume that owner instead
of separate `h-9`, padding-derived heights or wrapping minimum heights. Metric
segments shrink with their group and truncate their labels with full accessible
names and hover text. Inputs and native selects retain their existing handlers.

MVP/evidence: Seven modules, below the 10-module / 40 KB cap. GitHub's reference
button measures 28 px. Live dashboard actions, selector, search and metric group
also measure 28 px. At 390 px viewport width the metric group has equal client and
scroll widths (314 px). At 1113 px the Geo location button remains 28 px high,
ellipsizes its full label, and its value cell has equal client and scroll widths
(135 px). View switching, metric toggling, search and whole-run selection work.
Canvas checks, both shared package builds and the Geo composition check pass.
The native affected receipt binds broader validation to the committed candidate.

GTM/rollback: This improves the existing free local interface without adding a
package or network request. Revert the revision as a unit to restore the previous
control geometry; workspace data and preferences need no migration.

## Shared form height follow-up (2026-09-29)

PRD: Match the reference 28 px height for dashboard source selection, source path
fields, Save, Open actions, and settings text/number/drop-down controls. Inline
labels align with the same height; long values remain bounded with ellipsis.

TAD/ADR: `UI_THEME_TOKENS.control.singleLine` remains the geometry owner.
`normalizeSingleLineControlClassName` rejects conflicting height, padding,
line-height, box-sizing, overflow and wrapping utilities, including responsive
variants. Panel primitives and settings rendering use it. Persisted panel input
preferences migrate on read and write. Row density remains independent of control
height. Multiline settings editors reuse decoration without fixed height or nowrap.
Dashboard Open actions reuse `MainPanelIconButton` and Help's `action.open` icon;
accessible labels, disabled behavior and existing file handlers remain intact.

MVP/GTM: Local/offline presentation change, no service, dependency or pricing
change. Budget: 14 modules, under 50 KB patch (including one browser-test readiness fix). Focused typography migration tests
cover canonical sizing, idempotence, both density options, multiline preservation
and source-owner guards. Live desktop measurements: all eight dashboard controls
and Integrations' context dropdown are 28 px; JSON editor remains 130 px/pre-wrap.
At 390 px, Integrations content/scroll widths are 356/356 px; dashboard form widths
are 348/348 px. Native affected validation is recorded with release proof. Full-app boot readiness
accepts multiple source roots; all subsequent named-control and storage assertions remain.
Rollback: revert this follow-up; no content or storage-format migration is needed.

## Semantic dropdown consolidation (2026-09-29)

PRD: Main Panel, Floating Panel and Bottom Panel fields must expose dropdown
choices as inspectable, hit-testable page controls. They reuse the Editor Workspace
reference menu, shared typography, bounded labels and control height. Native OS
select popups and new per-panel dropdown variants are forbidden in panel owners.

TAD/ADR: `PanelSelect` delegates to `SemanticSelect`. Its button announces the field,
expanded state and menu relationship. A shared `DropdownMenuSurface` and option-row
class owner serve toolbar and field menus. Options are real `menuitemradio` buttons
in the existing semantic `AnchorOverlay` portal; chevrons and selected indicators
have named SVG semantics. Choice handlers use `onValueChange` directly. No synthetic
select event or hidden native-select implementation remains. Form-value inputs are
only a submission/required-validation bridge. The standalone PDF viewer remains
outside panel/editor owners. All production dropdowns in features, components and
lib use the shared owner, including nested Bottom Panel object/camera editors.

Menus retain selected/disabled choices, groups, controlled and uncontrolled values,
form reset, arrow/Home/End navigation, typeahead, Escape, Tab and focus return.
The portal escapes clipped value cells and clamps to the viewport. Field tooltips
dismiss on dropdown open and ignore focus from React portal descendants, preventing
help from covering a menu option. Overlay attachment uses a stable ref callback; its geometry class stays a contract adapter over Base. Dynamic native enhancement preserves pre-existing focus. Shared SVG indicators stay centered; menu events remain observable and cancelled inspection gestures preserve their targets. Existing toolbar option icons are named SVG images, consistent with Editor Workspace and field indicators; none use hidden decoration or a generic wrapper.

MVP/evidence: Four registered `ui.panels.dropdown.*` checks cover keyboard/portal/
tooltip behavior, disabled choices and form reset, option parsing, and a recursive
native-select prohibition across panel and nested editor source owners. TypeScript,
shared builds and the local browser-runtime checks pass. Live Settings: each of the
three options passes `elementFromPoint` hit testing; keyboard movement and Escape
restore focus. At a 390 px viewport the menu is 220 px wide within x=29..249, all
options have 44 px touch rows, and pointer selection closes the menu. Broader native
validation and provider status remain separately reported exact-candidate evidence.
Existing component and browser checks now open the visible menu and click its real
option buttons through shared test helpers. This preserves model, workspace, widget,
XR, and form behavior checks without native-select compatibility shims. Review cap:
150 files / 400 KB patch; existing files above 600 lines do not grow.

GTM: Removes an inspection and automation obstacle from the existing free, offline
interface. No new package, service, model call or measured commercial claim.
Rollback: revert this consolidation as one revision, including value-handler API
migration and regression registration. Workspace data and saved values are unchanged.

## Semantic colour palette and field layout (2026-09-29)

PRD: Every applicable colour picker in Main, Floating and Bottom Panel editors must
open an inspectable page palette. Graph Fields must leave enough room for editing,
with compact shortcuts and clear schema headings rather than duplicate labels.

TAD/ADR: `PanelColorPicker` owns the named button, current-colour SVG, shared square
28 px control (44 px on touch layouts), focus and semantic overlay. Its lazy-loaded
`ColorPalette` owns the pointer/keyboard saturation-brightness surface, hue range,
shared MVP presets, RGB channels and validated hex input. Palette fields are native
HTML buttons/inputs; no hidden native colour input, generic div or aria-hidden
palette decoration remains. Shared colour conversion resolves CSS palette tokens;
invalid hex drafts never reach the source callback. All former native colour inputs,
including XR/procedural object editors in Bottom Panel, consume this owner. Existing
free-text CSS colour fields retain their source syntax; opening a picker never
rewrites it. No dependency, network request, eyedropper permission or model call.

Graph Fields uses two balanced panes and a shared shortcut menu. Container width
selects the stacked layout; inner field grids size from available space. Schema
Metadata/Context editors stack in narrow panes, reuse the existing editor-height
owner, and omit duplicated headings. Selection summaries truncate within the header.
The shared colour swatch geometry replaces the old rectangular 32 × 24 px variant.

MVP/evidence: cap 50 files / 180 KB patch; new owners remain below 600 lines and the
palette loads only when opened. Registered checks cover colour round trips and
clamps, keyboard activation, portal/tooltip behavior, valid and invalid hex input,
RGB editing, focus return, disabled controls, and recursive prohibition of native
colour variants. Existing procedural-save, responsive-owner and panel-form checks
remain active. Live browser review covers named controls, actual pointer selection,
colour readback, hit testing, responsive containment and Global Schema layout.
The final 12 focused cases, TypeScript and changed-file hygiene pass. All 17 palette
controls pass pointer hit testing in an unannotated browser tab. At 390 × 844,
buttons and inputs have 44 px touch targets, the palette is 288 px wide, and both
316 px stacked panes have equal client/scroll widths. Global Schema editors retain
120 px height. The annotated tab's external comment overlay intercepts pointer input;
keyboard editing and semantic discovery remain available there. Broader affected
validation is separate candidate evidence, not production parity.

GTM: Removes colour-editing and inspection friction in the existing free/offline
workflow. No pricing or adoption claim. Rollback: revert this revision as a unit;
colour values and workspace formats require no migration.

## Compact renderer menu and shared help (2026-09-29)

PRD: Canvas View choices must match their section headers in height, keep long
names on one line, and expose explanations on hover or focus. Repeated renderer
headings, badges and enablement paragraphs must not crowd the choices.

TAD/ADR: `ToolbarDropdownSelect` and the existing shared menu row own geometry.
`Canvas2dRendererSelect` renders an icon and choice name; parent sections retain
their current value. Retire the wrapping-copy, inline metadata and hint variants.
`buildCanvasViewOptionHelp` reuses the role/action/outcome and settings-value help
builders with renderer metadata and the canonical default. Categorical choices
do not invent numeric bounds. Disabled reasons and enablement guidance join the
same portal tooltip. A named lock icon conveys unavailability; aria-disabled
buttons remain focusable and hit-testable while click dispatch remains guarded.
Arrow/Home/End navigation includes expanded children, and live option refreshes
preserve focus. Selection and invocation metadata retain their existing owners.

MVP/evidence: cap 15 files / 60 KB patch; no dependency or runtime request added.
Eleven focused checks pass, covering help/disabled dispatch, focus preservation,
retired-variant prohibition, tooltip ownership, menu grouping, 2D return behavior,
touch sizing and responsive containment. Browser measurements show all 18 rows at
28 px on desktop and 44 px in a 390 px viewport. Desktop buttons pass pointer hit
testing; both widths have no horizontal menu overflow. Disabled Dashboard focus
shows the role/action/outcome, default and enablement help in an unclipped portal;
Enter leaves its selection unchanged. The temporary viewport and surface-mode
changes were restored. Renderer source contracts follow the current Dashboard
surface/chart modules. The XR persistence fixture edits the shared palette Hex
field rather than dispatching a change event to the retired native colour input.
Affected release validation is reported per candidate, not inferred from this proof.

GTM: Reduces scanning and inspection effort in the existing free/offline interface.
No adoption or revenue claim. Rollback: revert this revision as a unit, including
its owner and regression updates; saved choices and source formats need no migration.

## Shared neutral borders and resize affordances (2026-09-29)

PRD: Main Panel, Floating Panel, Bottom Panel, toolbar and applicable form controls
must share the reference border thickness and opacity. Explorer boundaries must
remain visible, selectable and usable with pointer or keyboard input.

TAD/ADR: The existing theme token owner exports neutral border width, color and
outline utilities. Shared CSS owns the 1 px surface shorthand; toolbar, modal,
panel, menu and workspace boundaries consume it. Panel/table dividers use the same
neutral color as controls. Remove the darker explorer shadow and toolbar divider
opacity override. Intent and focus colors retain their meaning.

The semantic HR separator draws one 1 px neutral line inside an 8 px hit target.
Full-length and centered-grip geometry share its color, thickness and interaction
owner. No decorative child, generic div or aria-hidden affordance is introduced.
The existing resize runtime handles axis arrows in 8 px steps (Shift: 32 px),
reuses pointer bounds and cleans up its listeners. Both explorer implementations
consume that runtime. When the workspace stacks, the explorer boundary changes
to a horizontal separator and adjusts bounded pane height; desktop width remains
independent. Saved workspace data and document formats are unchanged.

MVP/evidence: cap 20 files / 80 KB patch; no dependencies or network services added.
Registered guards prohibit the old filled separator and duplicate border rules;
keyboard tests cover direction, bounds, modifiers, commit and listener disposal.
Focused validation and live measurements are recorded in the candidate handoff.
Release validation is separate evidence and does not establish production parity.

GTM: Reduces visual inconsistency and resize friction in the existing free/offline
editor. No pricing or adoption claim. Rollback: revert this revision as one unit;
no storage or document migration is required.

## Visible workspace dividers (2026-09-29)

PRD: Explorer and editor boundaries must remain perceptible across the full pane,
including the Source Files header and Monaco line-number gutter. Resize targets
remain semantic and keyboard usable.

TAD/ADR: Shared border CSS uses a stronger neutral workspace divider with the
1 px reference width.
Explorer separators draw a full-length line within their 8 px hit area. The
Source Files header, workspace toolbar and Monaco gutter consume the same divider;
surface control outlines use the same neutral token.

MVP/evidence: cap 10 files / 20 KB patch; no dependencies, services or stored-data
changes. Browser measurements confirm full-length separator geometry and 1 px
header and gutter borders. Focused contracts, type checking and the affected gate
are reported in the candidate handoff. GTM: clearer pane boundaries in the local,
offline editor. Rollback: revert this revision; no migration is required.

## Reference border parity (2026-09-29)

PRD: Explorer, toolbar, Main Panel and Settings use one visible 1 px border.
Resize and menu controls remain selectable.

TAD/ADR: The shared border token owns color (`#e5e7eb` light; dark values
unchanged). The 1 px utility feeds headers, toolbar, gutter and panels. Explorer
and toolbar separators center the line in 8 px hit areas. Collapsed explorer
sections omit duplicate borders. Toolbar groups use named `hr` elements;
native buttons and resize controls retain interaction.

MVP/evidence: cap 11 files / 20 KB; no dependency or data change. Focused tests,
types, browser styles and affected gate are in the handoff. The storage-auth
smoke reads the semantic select button value and passes. GTM: clearer borders
in the free offline app. Rollback: revert this revision; no migration.

## Single boundary ownership (2026-09-29)

PRD: Match the light 1 px reference and remove adjacent lines that make canvas,
explorer and Settings boundaries look thicker. Keep semantic controls selectable.

TAD/ADR: The canvas resize HR owns the full-height boundary; its adjacent pane
has no right border. Explorer sections defer their bottom border to a following
resize HR, and the last expanded section defers to the panel frame. Settings
section top borders own the boundary below workspace controls. Main, Floating
and Bottom panel chrome consumes the same neutral border token; no local color
or opacity override is introduced. Resize hit areas remain 8 px and keyboard usable.

MVP/evidence: cap 10 files / 20 KB; no new dependency, service or storage change.
Focused contracts, type checking, browser geometry and affected checks are recorded
in the handoff. GTM: consistent boundaries in the existing free/offline editor.
Rollback: revert this follow-up as one unit; no data migration is required.

## Menu and form reference alignment (2026-09-29)

PRD: Dropdown separators, labels, text inputs and choices match the shared border
and single-line height. Long values ellipsize without horizontal overflow. Menu
and workspace separators stay semantic, named and visible to selection tooling.

TAD/ADR: SurfaceSeparator renders one neutral 1 px line in an 8 px hit area,
replacing raw and hidden HR variants in toolbar, column menus and editor panes.
Column-menu rows reuse the shared menu owner; dashboard inputs use PanelTextInput.
The responsive owner supplies one control height: 28 px desktop and 44 px on touch
or narrow viewports. Local field/action height overrides and the dark-only Settings
border are removed. Main, Floating and Bottom panels consume these same owners.

MVP/evidence: cap 14 files / 40 KB; no dependency, service or stored-data changes.
Check named separators, keyboard menus, computed borders/heights and ellipsis at
desktop/mobile widths; record type, focused and affected checks in the handoff.
GTM: more consistent controls in the existing free/offline app. Rollback: revert
this successor; no migration is required.

## Timeline and renderer reference alignment (2026-09-29)

PRD: Timeline, Flowchart, Architecture, Activity, GitGraph, Version Graph and
Renderer topology reuse the Main/Floating/Bottom panel reference. Neutral edges
are one 1 px stroke; applicable controls and labels use 28 px desktop or 44 px
narrow/touch height. Long labels ellipsize inside their available width.

TAD/ADR: Remove local timeline inset strokes and 20–26 px control variants; the
shared border/control tokens own their replacement. Extract player styles from
the oversized transport stylesheet, leaving the Gantt sibling as the sole owner
of its variant. Activity and renderer rows consume PanelTextInput/PanelSelect.
Graph headers and topology summaries have bounded semantic wrappers. Transport
icons remain named and visible; compact clip move buttons retain hit testing.
Graph data/selection colors and intentional diagram scrolling retain their roles.

MVP/evidence: 45-minute implementation budget, 26 files / 100 KB patch, no dependency,
service or storage-schema change. Verify desktop/mobile borders, heights, bounds,
keyboard controls and pointer targets; report focused/type/affected checks in the
candidate handoff. Reuse existing help and tooltip owners. GTM: consistent controls
in the free/offline editor. Rollback: revert this successor as one unit; no migration.

## Warehouse and semantic-space reference alignment (2026-09-29)

PRD: Warehouse inspection, Python lesson controls and Semantic space follow the
same neutral 1 px border and 28 px desktop / 44 px narrow-touch control reference.
Clip names and constrained fields ellipsize; their accessible names retain the
full content. GitGraph and Version Graph have one panel frame each.

TAD/ADR: Panel wrappers own graph frames; InteractiveMermaidDiagram owns only
rendering/selection and explicitly names its SVG. Remove Python's local 36/44 px
pane overrides and warehouse/Semantic space 44 px button variants. Reuse shared
control/border tokens and PanelTextInput/PanelSelect. Warehouse tracks and camera
use a bounded adaptive grid with internal scrolling. Authored wrappers use named
sections, headers, navigation and figures; confirmed image regions are native
select buttons. Existing data, playback and camera permission owners remain.

MVP/evidence: cap 15 files / 75 KB (13 files / 68 KB measured), no new dependencies. Check duplicate frames, desktop/touch sizing, clips, selection, TypeScript and presentation contracts; broader release evidence is separate.
GTM: consistent free/offline learning and inspection controls. Rollback: revert; no persisted-format migration.

## Canvas setting descriptions (2026-09-29)

PRD/TAD/ADR: Display Controls and Document Modes identify settings visibly; values remain secondary. Shared rows preserve native buttons, outputs, invocation metadata, height and ellipsis owners.
MVP: cap 10 minutes, 6 files / 20 KB; browser/menu checks verify names and state. GTM: clearer free/offline controls. Rollback: revert; no data or dependency change.

## XR hover fidelity (2026-09-29)

PRD/TAD/ADR: XR subjects reuse the interactive HTML hover box, replacing name sprites.
Pointer exit bridges to the box; removal/document changes clear it; tapping selects.
Timeline owns its top edge; remove the inspector's adjacent stroke.
MVP/GTM: free/offline; cap 8 files / 30 KB / 20 minutes; verify hover, selection and
borders. Rollback: revert this successor; no data migration.

## XR playback visibility (2026-09-29)

PRD/TAD/ADR: Keep the authored scene visible through continuous playback. Canvas owns adaptive DPR through its declared prop; the frame budget reports changes to it. Remove frame-local DPR writes that race Canvas reconfiguration and repeatedly clear the drawing buffer. Reset resolution on renderer lifecycle changes; existing camera, asset, hover and source owners remain.

MVP/evidence: cap 8 files / 30 KB; diagnosis extended beyond the initial 20 minutes. Reproduced transparent output with valid camera poses and draw calls; verified playback beyond the 13-second failure at DPR 0.5. Lifecycle/budget checks: 10/10. Release checks recorded separately. GTM: stable free/offline playback with bounded pixel work. Rollback: revert; no dependency, data migration or new module.

## ADLC browser closeout (2026-09-29)

PRD/TAD/ADR: Design acceptance waits for source activation and dismisses overlapping mobile panels through native Close buttons before opening Design. Dashboard hides its shared front toolbar while configuration is open so controls remain hit-testable. Acceptance waits for save/close before reselecting; selection must still reveal actions only. Reuse existing owners and exact semantic diagram and setting names; retain pointer, keyboard, touch, theme and overflow checks. MVP/GTM: diagnosis and validation exceeded the initial 20 minutes; bound the follow-up implementation to 10 minutes, eleven files / 30 KB total, free/offline, no new module or dependency. Local and protected CI receipts remain separate; END ADLC requires protected integration and authorized runtime delivery. Five slow checks use separate native groups with unchanged five-minute command limits and exact-once coverage; the standard group retains its 15-minute cap. Design acceptance passes at 360/1280 px across light/black/dark. Rollback: revert this closeout successor. Field and toolbar overlays now reuse Base’s mousedown outside-dismiss helper: pointer interception occurs first, cancelled mouse gestures retain the popup, and disposal cancels pending dismissal. Exact consumer gesture tests and canonical Dev proof cover this regression; native annotation-picker automation remains unavailable.
2027-01-01: statuses use the shared intent colors, and h1-h6 follow the shared scale (app `interface`, Markdown `document`, slides `presentation`).
Shared-skill disposition: no-change — colors and heading sizes change no portable procedure.
