import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { JSDOM } from 'jsdom'
import { exportGraphAsCenteredSvgMarkup } from '@/lib/graph/graphCenteredSvg'
import { defaultSchema } from '@/lib/graph/schema'
import { UI_FONT_SANS, UI_FONT_MONO, UI_TEXT_SCALE, buildUiTypographyCss, normalizeUiTextClasses } from 'grph-shared/ui/typography'
import { UI_THEME_TOKENS, normalizeSingleLineControlClassName, singleLineControlDecorationClassName } from 'grph-shared/ui/themeTokens'
import { readDataViewSingleLineControlClassName } from '@/lib/ui/dataViewDensity'
import { coercePanelTypography } from 'grph-shared/ui/panelTypography'
import { panelHeadingFontSizePx } from 'agentic-design-system/sections'
import { getMarkdownHeadingFontSizePx } from '@/features/markdown/ui/markdownTypography'

export function testApplicationTypographyMatchesDashboardReference() {
  assert.deepEqual(UI_TEXT_SCALE.xs, { size: 12, line: 16 })
  assert.deepEqual(UI_TEXT_SCALE.sm, { size: 14, line: 20 })
  assert.deepEqual(UI_TEXT_SCALE.base, { size: 16, line: 24 })
  assert.deepEqual(UI_TEXT_SCALE['3xl'], { size: 30, line: 36 })
  const generated = fs.readFileSync(path.resolve('src/styles/kgTokens.generated.css'), 'utf8')
  for (const row of buildUiTypographyCss().split('\n').filter(row => row.trim().startsWith('--kg-'))) {
    assert.ok(generated.includes(row), 'Central CSS must contain the exact pinned typography roles')
  }
  assert.ok(generated.includes('--kg-font-sans: var(--agentic-font-sans)'))
  assert.ok(generated.includes('--kg-font-mono: var(--agentic-font-mono)'))
  for (const presentation of [false, true]) for (let depth = 1; depth <= 6; depth++) {
    assert.equal(getMarkdownHeadingFontSizePx({ depth, presentation }), panelHeadingFontSizePx(depth, presentation),
      'Canvas headings must use the shared chrome heading token')
  }
  const heading = fs.readFileSync('src/features/markdown/ui/MarkdownHeadingBlock.tsx', 'utf8')
  assert.ok(heading.includes('agentic-action-heading') && heading.includes('data-agentic-heading-scale'))
  assert.ok(!heading.includes('getMarkdownHeadingTextSizeClass') && !heading.includes('kg-truncate'))
  assert.ok(!/\btext-(?:base|lg|xl|[2-5]xl)\b/.test(heading), 'Panel headings must not carry a local type scale')
}

export function testApplicationTypographyLoadsBeforeBuild() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'typography-source-'))
  try {
    const shared = path.join(root, 'node_modules/grph-shared')
    fs.mkdirSync(path.join(shared, 'src/ui'), { recursive: true })
    for (const file of ['package.json', 'src/ui/fontStacks.js', 'src/ui/shared-ui-profile.json', 'src/ui/graph-profile.json', 'src/ui/design-runtime-profile.json']) {
      fs.copyFileSync(path.resolve('../grph-shared', file), path.join(shared, file))
    }
    const output = execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { UI_FONT_SANS, UI_FONT_MONO } from 'grph-shared/ui/fontStacks'; console.log(JSON.stringify([UI_FONT_SANS, UI_FONT_MONO]))",
    ], { cwd: root, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
    assert.deepEqual(JSON.parse(output), [UI_FONT_SANS, UI_FONT_MONO])
    assert.equal(fs.existsSync(path.join(shared, 'dist')), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}

export function testApplicationTypographyMigratesLegacyPreferences() {
  for (const size of [8, 9, 10, 11, 12]) {
    const value = `font-sans text-[${size}px] tracking-wide`
    assert.equal(normalizeUiTextClasses(value), 'font-sans text-xs tracking-normal')
    assert.equal(normalizeUiTextClasses(normalizeUiTextClasses(value)), normalizeUiTextClasses(value))
    assert.equal(coercePanelTypography({ microLabelTextSizeClass: `text-[${size}px]` }).microLabelTextSizeClass, 'text-xs')
  }
  assert.equal(normalizeUiTextClasses('font-serif text-[15px]'), 'font-serif text-[15px]')
  assert.equal(coercePanelTypography(null).microLabelTextSizeClass, 'text-xs')
  const legacy = 'w-full h-6 md:h-9 !min-h-10 max-h-12 py-1 p-2 leading-10 whitespace-normal overflow-visible rounded border text-right'
  const normalized = normalizeSingleLineControlClassName(legacy)
  assert.equal(normalized, `w-full rounded border text-right ${UI_THEME_TOKENS.control.singleLine}`)
  assert.equal(normalizeSingleLineControlClassName(normalized), normalized, 'Saved migrations must be idempotent')
  assert.equal(coercePanelTypography({ keyValueInputClass: legacy }).keyValueInputClass, normalized)
  assert.equal(readDataViewSingleLineControlClassName('compact'), readDataViewSingleLineControlClassName('comfortable'),
    'Row density must never change single-line control height')
  const multiline = singleLineControlDecorationClassName(normalized)
  assert.ok(!multiline.includes('h-[') && !multiline.includes('nowrap') && !multiline.includes('overflow-hidden'),
    'Multiline fields must retain intrinsic height and wrapping')
  for (const file of ['src/lib/ui/panelFormControls.tsx', 'src/features/settings/ui.tsx',
    'src/hooks/store/uiSliceInitialState.ts', 'src/hooks/store/uiSliceCoreActions.ts']) {
    const source = fs.readFileSync(file, 'utf8')
    assert.ok(source.includes('normalizeSingleLineControlClassName'), `${file} must reject legacy/caller height variants`)
  }
  const dashboard = fs.readFileSync('src/features/agent-ready/AgentMissionDashboardExport.tsx', 'utf8')
  assert.ok(dashboard.includes('UI_THEME_TOKENS.control.singleLine'))
  assert.ok(dashboard.includes('iconKey="action.open"') && !dashboard.includes('>Open</button>'))
  assert.ok(!/className="[^"\n]*\b(?:h-[0-9]|p-2)[^"\n]*"/.test(dashboard), 'Dashboard controls must use shared sizing')
  assert.ok(dashboard.includes('kind="disclosure"') && dashboard.includes('title="Markdown dashboard"'))
  assert.ok(!dashboard.includes('<details'), 'Markdown dashboard chrome belongs to the shared panel disclosure')

}

export function testApplicationTypographyExportsValidSvgFonts() {
  const svg = exportGraphAsCenteredSvgMarkup({
    graphData: { type: 'Graph', nodes: [{ id: 'a', type: 'Entity', label: 'Readable label', x: 0, y: 0, properties: {} }], edges: [] },
    schema: defaultSchema, widthPx: 800, heightPx: 600, includeXmlDeclaration: false,
  })
  assert.ok(svg)
  const dom = new JSDOM(svg, { contentType: 'image/svg+xml' })
  try {
    const label = dom.window.document.querySelector('[data-role="node-label"]')
    assert.ok(label)
    assert.equal(label.getAttribute('font-family'), UI_FONT_SANS)
    assert.equal(label.textContent, 'Readable label')
  } finally { dom.window.close() }
}

const sources = (root: string): string[] => fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
  if (['__tests__', 'tests', 'testing'].includes(entry.name)) return []
  const file = path.join(root, entry.name)
  return entry.isDirectory() ? sources(file) : /\.(tsx?|m?js|css)$/.test(file) ? [file] : []
})

export function testApplicationTypographyForbidsLegacyVariants() {
  const violations: string[] = []
  for (const root of ['src', '../grph-shared/src', '../gympgrph/src']) for (const file of sources(path.resolve(root))) {
    if (file.endsWith('/ui/typography.ts') || file.endsWith('/ui/fontStacks.js') || file.endsWith('/kgTokens.generated.css') || file.endsWith('/styles/shared-ui-profile.css')) continue
    const content = fs.readFileSync(file, 'utf8')
    if (/<dt\b[^>]*(?:font-(?:bold|semibold|medium|normal)|microLabelClass|text-(?:xs|sm|base)\b|leading-|tracking-|uppercase)/u.test(content)) violations.push(`${file}: use shared fact label typography`)
    if (/text-\[\d+(?:\.\d+)?(?:px|rem)\]/.test(content)) violations.push(`${file}: use the shared text scale`)
    if (/tracking-(?:wide|wider|widest|tight|tighter)\b|tracking-\[[^\]]+\]/.test(content)) violations.push(`${file}: use normal letter spacing`)
    // A fallback inside the shared font token only applies where the token is absent, as in an exported standalone SVG.
    const local = content.replace(/var\(--agentic-font-(?:sans|mono),[^)]*\)/g, 'var(--token)')
    if (/(?:-apple-system|SFMono-Regular|BlinkMacSystemFont|system-ui|sans-serif)/.test(local)) violations.push(`${file}: import the shared font stack`)
    if (/letter-spacing\s*:\s*[.\d]+(?:px|em)/.test(content)) violations.push(`${file}: use normal letter spacing in exports`)
    const sizes = Object.values(UI_TEXT_SCALE).map(role => Number(role.size))
    for (const pattern of [/font-size\s*:\s*(\d+(?:\.\d+)?)px/g, /font-size=["'](\d+(?:\.\d+)?)["']/g,
      /fontSize[:=]\s*\{?(\d+(?:\.\d+)?)(?=\s*[,}])/g, /\.font\s*=\s*`(?:\d+ )?(\d+(?:\.\d+)?)px/g]) {
      for (const match of content.matchAll(pattern)) if (Number(match[1]) >= 1 && !sizes.includes(Number(match[1]))) {
        violations.push(`${file}: font size ${match[1]} must use the shared scale`)
      }
    }
  }
  assert.deepEqual(violations, [], 'Legacy typography must not return through a local override')
}
