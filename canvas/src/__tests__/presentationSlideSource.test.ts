import assert from 'node:assert/strict'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { buildPresentationArtifactFromMarkdown } from 'grph-shared/presentation/index'
import { exportDeckPptx, loadDeckAssetsFromApp } from '@/features/markdown-workspace/main/exports/exportPptx'
import MarkdownPreview from '@/features/markdown/ui/MarkdownPreview'
import { buildSlideFragmentConfig } from '@/features/markdown/ui/markdownPreviewFragments'
import { getSlideColumnTokens, getSlideTokens, splitSlides } from '@/features/markdown/ui/markdownPreviewSlides'
import { hasLaunchDropdownExportActions } from '@/lib/toolbar/LaunchDropdownExportMenu'
import { WORKSPACE_EXPORT_MENU_ITEMS } from '@/lib/toolbar/exportMenuSsot'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

const DECK = [
  '---', 'title: Deck', 'layout: cover', '---', '# Cover', 'subtitle', '<!--', 'open with the ask', '-->', '---', 'layout: two-cols', 'transition: slide-left', '---', '# Plan', 'left side', '::right::', 'right side[^1]',
  '---', '# Steps', '<v-click>one</v-click>', '', '<v-click>two</v-click>', '---', '[^1]: Source: ledger.',
].join('\n')
const tokenText = (tokens: unknown): string => JSON.stringify(tokens)

export function testPresentationScreenAndPowerPointShareOneSlideGrammar() {
  const { slides } = splitSlides(DECK)
  const file = buildPresentationArtifactFromMarkdown({ markdown: DECK })
  assert.equal(slides.length, 3)
  assert.equal(file.slides.length, slides.length)
  slides.forEach((slide, index) => assert.equal(slide.notes || '', file.slides[index]!.speakerNotes))
  assert.equal(slides[0]!.notes, 'open with the ask')
  assert.equal(splitSlides('# A\n\nx\n\n## B\n\ny').slides.length, 2, 'sections are slides when a document has no break')
  assert.equal(splitSlides('---\n# First\nBody\n---\n# Second').slides.length, 2, 'a leading break is not front matter')
}

export function testPresentationSlideTokensExcludeSettingsNotesAndNeighbours() {
  const { slides } = splitSlides(DECK)
  const plan = slides[1]!, tokens = tokenText(getSlideTokens(plan))
  assert.equal(plan.meta.layout, 'two-cols')
  assert.ok(!/transition|two-cols|open with the ask|Steps/.test(tokens), 'settings, notes and other slides must not render')
  const { left, right } = getSlideColumnTokens(plan)
  assert.match(tokenText(left), /left side/)
  assert.ok(!/right side|::right::/.test(tokenText(left)))
  assert.match(tokenText(right), /right side/)
  assert.match(tokenText(right), /ledger/, 'a footnote belongs on the slide that cites it')
  assert.equal(slides[2]!.meta.layout, 'default', 'a deck-level cover styles the first slide only')
  assert.equal(splitSlides('# A\nleft\n\n::right::\n\nright').slides[0]!.meta.layout, 'two-cols')
}

export function testPresentationClickStepsAreCountedAndCanBeTurnedOff() {
  const steps = splitSlides(DECK).slides[2]!
  assert.equal(steps.clickSteps, 2)
  assert.deepEqual([buildSlideFragmentConfig({}, steps.meta, steps.clickSteps).enabled, buildSlideFragmentConfig({}, steps.meta, steps.clickSteps).steps], [true, 2])
  assert.equal(buildSlideFragmentConfig({ fragments: { enabled: true, steps: 4 } }, {}, 2).steps, 4)
  assert.equal(buildSlideFragmentConfig({ fragments: { enabled: true, steps: 4 } }, { fragments: false }, 2).enabled, false)
  assert.equal(buildSlideFragmentConfig({}, {}, 0).enabled, false)
}

export async function testPresentationReturnsToAFinishedSlideAndIgnoresTypingKeys() {
  const { dom, restore } = initJsdomHarness()
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 30))
  try {
    const doc = dom.window.document
    const container = doc.body.appendChild(doc.createElement('section'))
    const field = doc.body.appendChild(doc.createElement('input'))
    const root = createRoot(container as unknown as HTMLElement)
    const presentationApiRef = React.createRef<{ prev: () => void; next: () => void }>()
    root.render(React.createElement(MarkdownPreview, {
      markdownText: '# One\n\n<v-click>first step</v-click>\n\n<v-click>second step</v-click>\n\n---\n\n# Two\n\nlast', activeDocumentPath: 'docs/steps.md', highlightedLineRange: null,
      markdownWordWrap: true, markdownPresentationMode: true, markdownTextHighlight: false, uiPanelTextFontClass: 'font-sans text-xs', uiPanelMonospaceTextClass: 'font-mono text-xs',
      previewOverlayScope: 'viewport', previewOverlayPortalTarget: null, previewScrollable: true, presentationApiRef,
    } as never))
    await settle()
    const shown = () => (doc.querySelector('[data-testid="markdown-presentation-root"]')?.textContent || '').replace(/\s+/g, ' ')
    const press = async (target: EventTarget, key: string) => {
      target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await settle()
    }
    assert.ok(!shown().includes('first step'), 'steps start hidden without any setting')
    await press(field, 'ArrowRight')
    assert.ok(!shown().includes('first step'), 'typing in a field must not move the deck')
    for (let index = 0; index < 3; index += 1) await press(doc.body, 'ArrowRight')
    assert.match(shown(), /last/)
    await press(doc.body, 'ArrowLeft')
    assert.match(shown(), /first step.*second step/, 'going back shows the finished slide')
    root.unmount()
  } finally {
    restore()
  }
}

export async function testPresentationPowerPointExportStaysOnThisOrigin() {
  assert.ok(WORKSPACE_EXPORT_MENU_ITEMS.some(item => item.id === 'pptx' && item.menuLabel.includes('.pptx')))
  assert.ok(hasLaunchDropdownExportActions({ pptx: () => undefined }))
  const asked: string[] = []
  const fetchImpl = (async (url: string) => {
    asked.push(url)
    return new Response(url.includes('big') ? new Uint8Array(64) : new Uint8Array([1, 2, 3]), { status: url.includes('gone') ? 404 : 200 })
  }) as unknown as typeof fetch
  const assets = await loadDeckAssetsFromApp({ sources: ['img/a.png', 'big.png', 'gone.png', '//example.test/x.png'], activeDocumentPath: 'docs/deck.md', maxBytes: 32, origin: 'http://localhost:5173', fetchImpl })
  assert.deepEqual(Object.keys(assets), ['img/a.png'])
  assert.ok(asked.length === 3 && asked.every(url => url.startsWith('http://localhost:5173/')), 'a remote address must never be requested')
  const toasts: Array<{ kind?: string; message?: unknown }> = []
  await exportDeckPptx({ exportBaseName: 'deck', activeDocumentPath: 'docs/deck.md', text: 'x'.repeat(5_000), pushUiToast: toast => { toasts.push(toast) } })
  assert.equal(toasts[0]?.kind, 'error')
  assert.match(String(toasts[0]?.message), /line 1 is longer than 4096 characters/)
}
