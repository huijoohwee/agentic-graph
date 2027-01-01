import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { buildDocumentFromMarkdown, checkDocument, openDocument, readDocumentAsMarkdown } from 'grph-shared/document/index'
import { buildWorkbookFromMarkdown, readWorkbookAsMarkdown } from 'grph-shared/office/markdownOfficeArtifacts'
import { buildPresentationArtifactFromMarkdown, checkPresentation, openPresentation } from 'grph-shared/presentation/index'
import { SLIDE_STAGE } from 'grph-shared/presentation/slideSettings'
import { FittedSlide } from '@/features/markdown/ui/FittedSlide'
import MarkdownPreview from '@/features/markdown/ui/MarkdownPreview'
import { PRESENTATION_BASE_SLIDE_SIZE_PX } from '@/lib/print/printLayoutTokens'
import type { MarkdownWorkspaceLayoutMode } from '@/features/markdown-explorer/workspaceUi'
import { MarkdownWorkspaceToolbar } from '@/features/markdown-workspace/MarkdownWorkspaceToolbar'
import type { MarkdownWorkspacePaneVisibility } from '@/features/markdown-workspace/main/types'
import { convertOfficeFiles } from '@/features/markdown-workspace/workspaceImport/localImportOffice'
import { CANONICAL_WORKSPACE_SEED_BASENAMES } from '@/features/workspace-fs/workspaceCanonicalSeedBundle'
import { WORKSPACE_EXPORT_MENU_ITEMS } from '@/lib/toolbar/exportMenuSsot'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

const demo = (kind: string): string => readFileSync(resolve(process.cwd(), `../docs/workspace-seeds/${kind}-demo.md`), 'utf8')

export function testOfficeDemosAreSourceFilesThatSaveWithoutFindings() {
  for (const kind of ['docx', 'pptx', 'xlsx']) {
    assert.ok(CANONICAL_WORKSPACE_SEED_BASENAMES.includes(`${kind}-demo.md`), `${kind} demo belongs in Source Files`)
    assert.ok(WORKSPACE_EXPORT_MENU_ITEMS.some(item => item.id === kind), `${kind} belongs in the export menu`)
  }
  const word = buildDocumentFromMarkdown({ markdown: demo('docx') })
  assert.deepEqual([word.findings, checkDocument(openDocument(word.bytes))], [[], []])
  const read = readDocumentAsMarkdown(word.bytes).markdown
  for (const part of ['<del', '<ins', '@comment:', '[^1]', '[[toc]]', 'header: Harbour Café refit']) assert.ok(read.includes(part), `the Word demo shows ${part}`)
  const deck = buildPresentationArtifactFromMarkdown({ markdown: demo('pptx') })
  assert.deepEqual([deck.findings, checkPresentation(openPresentation(deck.bytes)), deck.slides.length], [[], [], 7])
  assert.deepEqual(['metric', 'chart', 'table'].filter(kind => !deck.slides.some(slide => slide.elements.some(element => element.kind === kind))), [])
  assert.ok(deck.slides.some(slide => slide.settings?.hidden) && deck.slides.some(slide => slide.speakerNotes))
  assert.deepEqual(buildWorkbookFromMarkdown(demo('xlsx')).sheets, ['Sales by quarter', 'Costs', 'Opening hours'])
}

export async function testExcelFilesImportAsEditableTables() {
  const bytes = buildWorkbookFromMarkdown(demo('xlsx')).bytes
  const { files, failed } = await convertOfficeFiles([new File([bytes], 'Plan.xlsx'), new File(['no'], 'broken.xlsx')])
  assert.deepEqual([files.map(file => file.name), failed.map(entry => entry.name)], [['Plan.md'], ['broken.xlsx']])
  const text = await files[0]!.text()
  assert.match(text, /^## Sales by quarter\n\n\| Quarter \| Main room \|/)
  assert.match(text, /\| Staff \| \$165,000 \| \$168,400 \| \(\$3,400\) \|/)
  assert.equal(text, readWorkbookAsMarkdown(bytes).markdown)
}

export async function testPresentationIsOneOfTheWorkspaceViews() {
  const { restore, dom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const container = dom.window.document.getElementById('root')!, root = createRoot(container)
  try {
    const seen: MarkdownWorkspaceLayoutMode[] = []
    const Harness = () => {
      const [layoutMode, setLayoutMode] = React.useState<MarkdownWorkspaceLayoutMode>('editor')
      const [panes, setPanes] = React.useState<MarkdownWorkspacePaneVisibility>({ json: false, markdown: true, viewer: true, html: false })
      seen.push(layoutMode)
      return <MarkdownWorkspaceToolbar explorerOpen setExplorerOpen={() => {}} canvasOpen={false} setCanvasOpen={() => {}} layoutMode={layoutMode} setLayoutMode={setLayoutMode}
        markdownWordWrap setMarkdownWordWrap={() => {}} markdownTextHighlight={false} setMarkdownTextHighlight={() => {}} splitPaneVisibility={panes} setSplitPaneVisibility={setPanes} onToggleFullscreen={() => {}} />
    }
    await act(async () => { root.render(<Harness />) })
    const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Workspace panes"] button')].find(entry => entry.textContent?.trim() === label)!
    const on = () => ['Markdown', 'Viewer', 'Presentation'].filter(label => button(label).getAttribute('aria-pressed') === 'true')
    const press = (label: string) => act(async () => { button(label).click() })
    assert.equal(container.querySelectorAll('[title="Presentation"]').length, 1, 'there is one way in')
    assert.deepEqual(on(), ['Markdown', 'Viewer'])
    await press('Presentation')
    assert.deepEqual(on(), ['Presentation'], 'the views behind the presentation are not shown as on')
    await press('Presentation')
    assert.deepEqual([on(), seen.at(-1)], [['Markdown', 'Viewer'], 'editor'], 'pressing it again goes back to the view before')
    await press('Presentation')
    await press('Viewer')
    assert.deepEqual(on(), ['Markdown', 'Viewer'], 'choosing a view shows it instead of closing what was behind')
  } finally {
    await act(async () => { root.unmount() })
    restore()
  }
}

const showSlide = async (markdown: string, run: (container: HTMLElement) => void): Promise<void> => {
  const { restore, dom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const container = dom.window.document.getElementById('root')!, root = createRoot(container)
  try {
    await act(async () => {
      root.render(<MarkdownPreview markdownText={markdown} activeDocumentPath="/docs/deck.md" highlightedLineRange={null} markdownWordWrap markdownTextHighlight={false} markdownTokenStoreSync={false} selectionKind={null}
        uiPanelTextFontClass="font-sans" uiPanelMonospaceTextClass="font-mono" previewOverlayScope="container" previewOverlayPortalTarget={null} previewScrollable viewMode="presentation" showSidebar={false} />)
      await new Promise(done => setTimeout(done, 60))
    })
    for (let wait = 0; wait < 40 && !container.querySelector('[aria-label="Slide Document"]'); wait += 1) await act(async () => { await new Promise(done => setTimeout(done, 25)) })
    run(container)
  } finally {
    await act(async () => { root.unmount() })
    restore()
  }
}

export async function testSlidesOnScreenFollowTheExportedLayout() {
  assert.deepEqual([PRESENTATION_BASE_SLIDE_SIZE_PX.width / SLIDE_STAGE.width, PRESENTATION_BASE_SLIDE_SIZE_PX.height / SLIDE_STAGE.height], [2, 2], 'the screen and the PDF draw the same page as PowerPoint, at twice the pixels')
  const middle = (container: HTMLElement) => /\bjustify-center\b/.test(container.querySelector('[aria-label="Slide Content"]')?.className ?? '')
  for (const [markdown, cover] of [['# Title\n\nOne line', true], ['---\nlayout: cover\n---\n\n# Title\n\n- a\n- b\n- c', true], ['# Title\n\n- a\n- b\n- c', false]] as const) {
    assert.equal(buildPresentationArtifactFromMarkdown({ markdown }).slides[0]!.layout === 'title', cover)
    await showSlide(markdown, container => assert.equal(middle(container), cover, markdown))
  }
  await showSlide('## A long title over both columns\n\n- left\n\n::right::\n\n- right', container => {
    assert.match(container.querySelector('[aria-label="Slide Title"]')?.textContent ?? '', /A long title over both columns/)
    assert.doesNotMatch(container.querySelector('[aria-label="Slide Left Column"]')?.textContent ?? '', /long title/)
    assert.equal(container.querySelector('[aria-label="Slide Title"] bdi'), null, 'a slide title may wrap')
  })
}

export async function testOnlyAnOverfullSlideIsDrawnSmaller() {
  const { restore, dom } = initJsdomHarness('<!doctype html><html><body><section id="root"></section></body></html>')
  const container = dom.window.document.getElementById('root')!, root = createRoot(container), element = dom.window.HTMLElement.prototype, kept = ['clientHeight', 'offsetHeight'].map(key => [key, Object.getOwnPropertyDescriptor(dom.window.Element.prototype, key) ?? Object.getOwnPropertyDescriptor(element, key)] as const)
  const zoom = () => Number(container.querySelector<HTMLElement>('[data-slide-fit]')!.style.zoom)
  try {
    Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => PRESENTATION_BASE_SLIDE_SIZE_PX.height / zoom() })
    for (const [height, expected] of [[300, 2], [700, 1.5], [3_000, 1]] as const) {
      Object.defineProperty(element, 'offsetHeight', { configurable: true, get: () => height })
      await act(async () => { root.render(<FittedSlide key={height}><main data-slide-content=""><p>Words</p></main></FittedSlide>) })
      assert.equal(zoom(), expected, `${height} points of content`)
    }
  } finally {
    await act(async () => { root.unmount() })
    for (const [key, descriptor] of kept) if (descriptor) Object.defineProperty(element, key, descriptor)
    restore()
  }
}
