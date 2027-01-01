import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { buildPresentationArtifactFromMarkdown, readPresentationAsMarkdown } from 'grph-shared/presentation/index'
import { replaceMarkdownLineRange } from 'grph-shared/markdown/lineEditing'
import { SLIDE_STEP_EFFECTS, SLIDE_TRANSITIONS } from 'grph-shared/presentation/slideSettings'
import MarkdownPreview from '@/features/markdown/ui/MarkdownPreview'
import { hasSlideChartStyle, SlideChartDiagram } from '@/features/markdown/ui/SlideChartDiagram'
import { nextShownPosition } from '@/features/markdown/ui/useMarkdownPresentation'
import { lexMarkdown } from '@/features/markdown/ui/markdownPreviewLex'
import { splitSlides } from '@/features/markdown/ui/markdownPreviewSlides'
import { convertOfficeFiles } from '@/features/markdown-workspace/workspaceImport/localImportOffice'
import { isSupportedWorkspaceImportFile } from '@/features/markdown-workspace/workspaceImport/localImportFormats'
import { isImportedWebpageMarkdown } from '@/lib/markdown/sanitizeImportedMarkdown'
import { dashboardDeckMarkdown } from '@/components/DashboardCanvas/dashboardDeck'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

const DECK = '---\ntitle: Deck\ntransition: fade\n---\n\n# One\n\nBody\n\n---\n\n# Two\n\n<!-- notes: Say it -->\n\n---\n\n# Three\n'
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })

const mountDeck = async (start: string, run: (view: { container: HTMLElement; text: () => string; press: (label: string) => Promise<void>; key: (name: string) => Promise<void>; status: () => string; set: (selector: string, value: string) => Promise<void> }) => Promise<void>, { editable = true } = {}) => {
  const { dom, restore } = initJsdomHarness(), container = dom.window.document.createElement('div')
  dom.window.document.body.append(container)
  const root = createRoot(container)
  let current = start
  const Host = () => {
    const [text, setText] = React.useState(start)
    current = text
    return <MarkdownPreview markdownText={text} activeDocumentPath="/docs/deck.md" highlightedLineRange={null} markdownWordWrap markdownPresentationMode markdownTextHighlight={false} uiPanelTextFontClass="" uiPanelMonospaceTextClass=""
      previewOverlayScope="container" previewOverlayPortalTarget={null} previewScrollable markdownTokenStoreSync={false} viewMode="presentation" showSlideBar
      onReplaceLineRange={editable ? range => setText(now => replaceMarkdownLineRange({ markdownText: now, ...range })) : undefined} />
  }
  const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('.agentic-slide-bar button')].find(node => node.textContent === label)
  try {
    await act(async () => { root.render(<Host />) })
    for (let wait = 0; wait < 40 && !container.querySelector('.agentic-slide-bar'); wait += 1) await settle()
    await run({
      container, text: () => current, status: () => container.querySelector('.agentic-slide-status')?.textContent ?? '',
      press: async label => { const found = button(label); assert.ok(found && !found.disabled, `no "${label}" button`); await act(async () => { found.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) }); await settle() },
      key: async name => { await act(async () => { dom.window.document.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })) }); await settle() },
      set: async (selector, value) => { const field = container.querySelector<HTMLInputElement>(selector)!; await act(async () => { field.value = value; field.dispatchEvent(new dom.window.Event('change', { bubbles: true })) }); await settle() },
    })
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    restore()
  }
}

export async function testSlideBarEditsTheDeckSource() {
  await mountDeck(DECK, async ({ container, text, press, status, set }) => {
    assert.equal(status(), '1 of 3: One')
    await press('Next slide')
    assert.equal(container.querySelector<HTMLTextAreaElement>('.agentic-slide-notes')!.value, 'Say it')
    await press('Move earlier')
    assert.deepEqual([text().match(/^# .*/gm), status()], [['# Two', '# One', '# Three'], '1 of 3: Two'])
    await press('Duplicate')
    assert.equal(status(), '2 of 4: Two')
    await press('Hide slide')
    assert.match(text(), /---\nhidden: true\n---\n\n# Two\n\n<!-- notes: Say it -->\n\n---\n\n# One/)
    assert.equal(status(), '2 of 4: Two (hidden)')
    await press('Delete slide')
    assert.deepEqual(text().match(/^# .*/gm), ['# Two', '# One', '# Three'])
    await set('.agentic-slide-notes', 'New\nwords')
    assert.match(text(), /# One\n\nBody\n\n<!-- notes: New\nwords -->/)
    const transition = [...container.querySelectorAll('.agentic-slide-settings label')].find(label => label.firstChild?.textContent === 'Transition')!.querySelector('select')!
    assert.equal(transition.options[0]!.textContent, 'Fade (deck)')
    await set(`#${transition.id}`, 'wipe')
    assert.match(text(), /---\ntransition: wipe\n---\n\n# One/)
    await press('Add slide')
    assert.equal(status(), '3 of 4: New slide')
    assert.ok(text().startsWith('---\ntitle: Deck\ntransition: fade\n---\n'), 'the rest of the file stays as it was')
  })
}

export async function testSlideBarOnlyStepsThroughReadOnlyDecks() {
  await mountDeck('# One\n\n<v-click>later</v-click>', async ({ container, press }) => {
    assert.deepEqual([...container.querySelectorAll('.agentic-slide-bar button')].map(node => node.textContent), ['Previous slide', 'Next slide'])
    const shown = () => container.querySelector('[data-testid="markdown-presentation-root"] main')!.textContent ?? ''
    assert.ok(!shown().includes('later'))
    await press('Next slide')
    assert.ok(shown().includes('later'), 'Next shows the step that is left on the last slide')
  }, { editable: false })
}

export async function testSlideShowSkipsHiddenSlidesAndPlaysStepEffects() {
  const deck = '# One\n\n- <v-click effect="fade">**fir**st</v-click>\n- <v-click effect="wipe">second</v-click>\n\n---\nhidden: true\n---\n\n# Secret\n\n---\n\n# Three\n'
  const { slides } = splitSlides(deck)
  assert.deepEqual([nextShownPosition(slides, [0, 1, 2], 0, 1), nextShownPosition(slides, [0, 1, 2], 2, -1), nextShownPosition(slides, [0, 1, 2], 2, 1)], [2, 0, -1])
  await mountDeck(deck, async ({ container, key, press, status }) => {
    const effects = () => [...container.querySelectorAll('[data-agentic-step-effect]')].map(node => [node.textContent, node.getAttribute('data-agentic-step-effect')])
    assert.equal(container.querySelectorAll('li[data-kg-step-waiting]').length, 2, 'bullets wait with their words')
    await key('ArrowRight')
    assert.deepEqual(effects(), [['first', 'fade']])
    assert.equal(container.querySelectorAll('li[data-kg-step-waiting]').length, 1)
    await key('ArrowRight')
    assert.deepEqual(effects(), [['first', 'appear'], ['second', 'wipe']], 'an effect plays on its own click only')
    await key('ArrowRight')
    assert.equal(status(), '3 of 3: Three')
    await press('Previous slide')
    assert.equal(status(), '1 of 3: One')
  })
}

export function testSlideMotionNamesMatchTheSharedStyles() {
  const css = readFileSync(createRequire(import.meta.url).resolve('agentic-design-system/slide-deck.css'), 'utf8')
  for (const name of SLIDE_TRANSITIONS) assert.ok(name === 'fade' || css.includes(`[data-agentic-slide-transition="${name}"]`), name)
  for (const name of SLIDE_STEP_EFFECTS) assert.ok(name === 'fade' || css.includes(`[data-agentic-step-effect="${name}"]`), name)
}

export function testViewerNeverReadsSlideSettingsAsHeadings() {
  const deck = '---\ntitle: D\n---\n\n---\nlayout: cover\n---\n\n# One\n\n---\ntransition: wipe\nhidden: true\n---\n\n# Two', { tokens } = lexMarkdown(deck)
  assert.deepEqual(tokens.filter(token => token.type === 'heading').map(token => [(token as { text?: string }).text, token.startLine]), [['One', 9], ['Two', 16]], 'headings keep their source lines')
  const plain = 'layout: words\n---\n\nText'
  assert.equal(lexMarkdown(`# A\n\n${plain.replace('layout', 'plan')}`).tokens.filter(token => token.type === 'heading').length, 2, 'an ordinary underlined heading stays one')
}

export async function testStyledChartsDrawOnScreen() {
  const plain = 'xychart-beta\n  x-axis [A, B]\n  bar "One" [1, 2]\n  bar "Two" [3, 4]', stacked = plain.replace('\n', '\n%% chart: stacked\n')
  assert.deepEqual([hasSlideChartStyle(plain), hasSlideChartStyle(stacked), hasSlideChartStyle('flowchart LR\n%% chart: stacked\nA-->B')], [false, true, false])
  const { dom, restore } = initJsdomHarness(), container = dom.window.document.body.appendChild(dom.window.document.createElement('div')), root = createRoot(container)
  try {
    await act(async () => { root.render(<SlideChartDiagram code={stacked} />) })
    assert.match(container.querySelector('svg')?.getAttribute('aria-label') ?? '', /^Stacked bar chart\. One: A 1, B 2\. Two: A 3, B 4$/)
    assert.equal(container.querySelectorAll('svg rect').length, 6, 'four bars and two legend keys')
  } finally { await act(async () => { root.unmount() }); restore() }
}

export async function testPowerPointFilesImportAsEditableDecks() {
  const built = buildPresentationArtifactFromMarkdown({ markdown: DECK }), deck = new File([built.bytes], 'Board pack.pptx'), broken = new File(['x'], 'broken.pptx')
  assert.ok(isSupportedWorkspaceImportFile(deck))
  const { files, failed } = await convertOfficeFiles([deck, broken])
  assert.deepEqual([files.map(file => file.name), failed.map(entry => entry.name)], [['Board pack.md'], ['broken.pptx']])
  const text = await files[0]!.text()
  assert.equal(isImportedWebpageMarkdown(`${text}\n[a]: data:image/png;base64,AAAA`), false, 'opening a converted file must not rewrite it')
  assert.equal(isImportedWebpageMarkdown('---\nkgWebpageUrl: https://example.com\n---\n'), true)
  assert.deepEqual(splitSlides(text).slides.map(slide => [slide.text.match(/# (.*)/)?.[1], slide.notes, slide.meta.transition]), [['One', null, 'fade'], ['Two', 'Say it', 'fade'], ['Three', null, 'fade']])
  assert.equal(readPresentationAsMarkdown(buildPresentationArtifactFromMarkdown({ markdown: text }).bytes).markdown, text, 'an imported deck exports again without loss')
}

export function testDashboardsBecomeReadableDecks() {
  const spans = Array.from({ length: 24 }, (_, at) => `| s${at} | ${at + 1} | Unknown |`), header = `---\ntitle: Mission\nsnapshot: ${'x'.repeat(900_000)}\n---`
  const dashboard = [header, '# Mission run&#45;1', 'About this report.', 'Observed: 2026-05-28 · Complete coverage', '<!-- dashboard:generated:start -->',
    '## Spans', 'Selected run', ['| ID | Time ms | CPU ms |', '| --- | --- | --- |', ...spans].join('\n'), '## Nodes', '24', '## Density', '4%', '## Node Types', ['| Type | Nodes |', '| --- | --- |', '| Check | 23 |', '| Flow | 1 |'].join('\n'),
    '## Grid', 'Off', '<!-- dashboard:generated:end -->', 'After.'].join('\n\n')
  const markdown = dashboardDeckMarkdown(dashboard)!, deck = buildPresentationArtifactFromMarkdown({ markdown })
  assert.deepEqual(deck.slides.map(slide => slide.title), ['Mission run-1', 'Spans (1 of 3)', 'Spans (2 of 3)', 'Spans (3 of 3)', 'Key figures', 'Node Types', 'Grid'])
  assert.deepEqual(deck.findings, [], 'every slide fits')
  assert.equal(deck.slides.slice(1, 4).reduce((rows, slide) => rows + slide.elements.find(element => element.table)!.table!.rows.length, 0), 24, 'no row is lost')
  assert.equal(deck.slides[1]!.elements.find(element => element.kind === 'note')!.text, 'Selected run. No values: CPU ms')
  const chart = deck.slides[5]!.elements.find(element => element.chart)!.chart!
  assert.deepEqual([chart.horizontal, chart.categories, chart.series[0]!.values], [true, ['Check', 'Flow'], [23, 1]])
  assert.ok(deck.bytes.length < 80_000 && !markdown.includes('xxxx'), 'the stored snapshot stays out of the file')
  assert.equal(dashboardDeckMarkdown('# Just a document'), null)
  // The same document exported without this step still works: its data header does not count as slide text.
  assert.ok(buildPresentationArtifactFromMarkdown({ markdown: dashboard }).slides.every(slide => !slide.speakerNotes.includes('dashboard:')))
}
