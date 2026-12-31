import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8')
const row=read('grph-shared/src/react/keyTypeValueRow.tsx'),geo=read('gympgrph/src/geospatialPanelUi.tsx'),form=read('canvas/src/lib/ui/panelFormControls.tsx')
assert(row.includes("from 'agentic-design-system/react/ktv'"));assert(row.includes('<DesignSystemKeyTypeValueRow'))
assert(!/<dl\b/.test(row+geo+form),'product KTV bindings cannot recreate row markup')
assert(geo.includes("from 'agentic-design-system/react/ktv'"));assert(!geo.includes('KTV_KEY_TYPE_VALUE_GRID_CLASS_NAME'))
assert(!form.includes('KTV_FIELD_GRID_CLASS_NAME'),'form fields must use the same renderer')
const base=read('node_modules/@agentic-base/views-react/packages/views-react/src/controls/MenuControls.tsx')
assert(!base.includes('function KeyTypeValueRow'),'the installed Base source cannot retain the row renderer')
const designSystemRevision = JSON.parse(read('canvas/src/styles/shared-ui-profile.pin.json')).profile.registryRevision
assert.match(designSystemRevision, /^[a-f0-9]{40}$/u)
for (const manifest of ['package.json', 'canvas/package.json']) {
  assert.equal(JSON.parse(read(manifest)).dependencies['agentic-design-system'], `https://codeload.github.com/huijoohwee/agentic-design-system/tar.gz/${designSystemRevision}`)
}
console.log('PASS direct Design System KTV ownership; no Base, form or geospatial row variant')

assert(read('canvas/src/features/panels/views/graph-fields/GraphFieldsPanelControls.tsx').includes("from '@/lib/ui/panelFormControls'"))

const header=read('grph-shared/src/react/keyTypeValueLayout.tsx'),contract=read('grph-shared/src/ui/keyTypeValueRows.ts')
assert(header.includes("from 'agentic-design-system/react/ktv'"));assert(header.includes('<KeyTypeValueRow'));assert(!header.includes('KTV_FIELD_GRID_CLASS_NAME'))
assert(contract.includes('KTV_FIELD_GRID_CLASS_NAME = KTV_ROW_CLASS'));assert(!contract.includes('grid-cols-['))

const lock=JSON.parse(read('package-lock.json')),basePin=JSON.parse(read('package.json')).dependencies['@agentic-base/views-react']
assert.equal(JSON.parse(read('canvas/package.json')).dependencies['@agentic-base/views-react'],basePin)
for(const [name,entry] of Object.entries(lock.packages))if(name.endsWith('@agentic-base/views-react'))assert(entry.resolved?.endsWith(basePin.slice(-40)),'nested Base lock source must match the single pinned owner')

assert(read('canvas/vite.config.ts').includes("'yjs', 'agentic-design-system/ktv'"),'shared native entrypoint must prebundle before lazy panels open')

for (const p of ['canvas/src/features/panels/ui/Tooltip.tsx','canvas/src/features/panels/ui/NativeTitleTooltip.tsx','canvas/src/features/panels/ui/tooltipUtils.ts']) assert(!fs.existsSync(path.join(root,p)),'Retired hover implementations must be absent')
assert(read('canvas/src/main.tsx').includes("from 'agentic-design-system/react/hover'"))
assert(!/export function build(?:Numeric|SettingsValue|SettingsKey|RoleActionOutcome|Default)Tooltip/.test(read('canvas/src/lib/config-copy/tooltips.ts')))
console.log('PASS direct Design System hover ownership; no local panel, title delegate or generic syntax variant')

assert(read('node_modules/agentic-design-system/site/key-type-value.js').includes('export function createKeyTypeValueRows'))
assert(read('node_modules/agentic-design-system/packages/react-ktv/src/index.tsx').includes('key={row.id}'))

for (const file of ['CollapsibleSection.tsx', 'CollapsibleSubsection.tsx', 'ExpandCollapseAllButton.tsx', 'useCollapsibleSectionGroup.ts']) {
  assert(!fs.existsSync(path.join(root, 'canvas/src/features/panels/ui', file)), `Import ${file} from agentic-design-system/react/panels; Graph keeps no section alias`)
}
for (const file of [
  'canvas/src/features/panels/ui/MainPanelBody.tsx',
  'canvas/src/features/toolbar/FloatingPropsPanel.tsx',
  'canvas/src/features/strybldr/StrybldrTimelineBottomPanel.tsx',
]) {
  const source = read(file)
  assert(source.includes('agentic-panel-tab-layout') && source.includes('agentic-panel-tab-body'), `Expected Design System tab layout in ${file}`)
}
assert(read('canvas/src/features/observability-workspace/ObservabilityWorkspace.tsx').includes('PanelScrollRegion'))
console.log('PASS direct Design System section, collapse-group and scrolling ownership')

for (const [file, entry] of [['canvas/src/lib/ui/colorValue.ts','agentic-design-system/color'],['canvas/src/features/markdown/markdownIt.ts','agentic-design-system/markdown/parser'],['canvas/src/lib/markdown-core/ui/MarkdownInlineSelectionToolbar.tsx','agentic-design-system/react/rich-text']]) {
  const source=read(file); if(!source.includes(entry)) throw new Error(`Shared Markdown owner missing: ${file}`)
}

assert(read('canvas/src/lib/markdown-core/ui/MarkdownPreviewViewer.impl.tsx').includes("from 'agentic-design-system/react/viewer'"))
assert(read('canvas/src/lib/markdown-core/ui/MarkdownBlockContainerCore.impl.engine.runtime.tsx').includes('<ViewerSurface as={Tag}'))
assert(!/innerHTML\s*=|textContent\s*=|getMarkdownIt/.test(read('canvas/src/lib/markdown-core/ui/markdownBlockContainerCore.editInitialization.ts')),'activation must not rebuild rendered content')

// Cards and property rows: the Design System draws them once; the app supplies content, state and actions.
const { widgetCardStyleConflicts } = await import('agentic-design-system/widget-card')
const listSources = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
  const file = `${directory}/${entry.name}`
  if (entry.isDirectory()) return ['__tests__', 'node_modules'].includes(entry.name) ? [] : listSources(file)
  return /\.(?:css|js|mjs|ts|tsx)$/u.test(entry.name) ? [[file, read(file)]] : []
})
const sources = ['canvas/src', 'grph-shared/src', 'gympgrph/src', 'mcp'].flatMap(listSources)
const forbid = (what, reason, only = () => true) => {
  const matches = typeof what === 'function' ? what : source => what.test(source)
  const found = sources.filter(([file, source]) => only(file) && matches(source)).map(([file]) => file)
  assert.deepEqual(found, [], reason)
}
const isCode = file => !file.endsWith('.css')
const PROBE_CONTRACT = 'canvas/src/features/agent-ready/probeTreeContract.mjs'
const CARD_HEADER = 'canvas/src/components/StoryboardWidget/StoryboardWidgetPanelChrome.tsx'
const CARD_SURFACE = /^canvas\/src\/(?:components\/(?:StoryboardWidget(?:Canvas)?\/|RichMediaPanel|DashboardCanvas\/DashboardWidgetPalette)|features\/toolbar\/(?:WidgetPalette|FloatingPropsPanel)|lib\/cards\/)/u

forbid(source => widgetCardStyleConflicts(source).length > 0, 'Style cards in agentic-design-system/site/widget-card.css; an app stylesheet may set only --agentic-widget-card-padding', file => !isCode(file))
forbid(/agentic-widget-card/u, 'Use WIDGET_CARD_CLASSES or the parts in agentic-design-system/react/widget-card, not a typed class name', isCode)
forbid(/(?<!\[)data-kg-rich-media-storyboard-widget-header=/u, `Render StoryboardWidgetPanelChromeHeader; ${CARD_HEADER} is the one header for cards, widgets, media panels and groups`, file => isCode(file) && file !== CARD_HEADER)
assert(read(CARD_HEADER).includes('<WidgetCardHeader'), 'The app header supplies buttons to the shared WidgetCardHeader')
assert(read('canvas/src/features/toolbar/WidgetPaletteCardLayoutPreview.tsx').includes('<WidgetCardPreview'), 'The palette shows the shared card drawings')
forbid(/\b(?:amber|cyan|emerald|fuchsia|indigo|lime|orange|pink|rose|sky|teal|violet)-\d{2,3}\b/u, 'Cards take their colors from Design System tokens', file => CARD_SURFACE.test(file))
forbid(/--kg-(?:foreground|input-bg|muted-foreground)\b/u, 'Nothing defines this color name; use a --kg-text-* or --agentic-* token')
forbid(/(['"`])Probe-Tree Card\1|probe-tree-type-[12]/u, `Read probe card names and types from ${PROBE_CONTRACT}`, file => file !== PROBE_CONTRACT)
forbid(/const \w*KeyTypeValueRow = \(/u, 'Render KeyTypeValueStaticRow directly; a row component created while rendering drops the focus of its input', isCode)
forbid(/DashboardPrimitive\b[^;\n]*from '@agentic-base/u, 'Import DashboardPrimitive from agentic-design-system/react/dashboard', isCode)
for (const retired of [
  'components/StoryboardWidget/widgetSelectionChrome.css',
  'features/panels/ui/CanvasEditableKeyTypeValueRow.tsx',
  'features/panels/ui/canvasKeyTypeValueCompatibility.ts',
  'features/panels/ui/canvasKeyTypeValueRowAdapter.tsx',
  'features/storyboard-widget-manager/FlowManagerRegistryEditorPrimitives.tsx',
  'features/storyboard-widget-manager/WidgetRegistryFieldsEditor.tsx',
  'features/storyboard-widget-manager/WidgetRegistryPortsEditor.tsx',
  'features/storyboard-widget-manager/WidgetRegistrySchemaMappingsEditor.tsx',
  'lib/ui/StaticRichMediaPanelTextAnchorOverlay.tsx',
]) assert(!fs.existsSync(path.join(root, 'canvas/src', retired)), `${retired} was a duplicate; keep its replacement as the one owner`)
console.log('PASS direct Design System card ownership; one header, slot, palette drawing, probe table and property row')
