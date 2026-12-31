import assert from 'node:assert/strict'
import { act } from 'react'
import { canEditRenderedMarkdown } from '@/lib/markdown-core/ui/markdownRenderedEditSafety'
import { runViewerToolbarActionCase, pressToolbarControl } from './helpers/markdownWorkspaceViewerToolbarHarness'

export function testMarkdownViewerEditModeChoosesSourceForUnrenderableSyntax() {
  for (const source of ['plain words', '**bold** and _italic_ with ==mark==', 'run `@key:Ctrl+S` on [[Page]]', '- [ ] task', 'see [site](https://example.com)']) {
    assert.equal(canEditRenderedMarkdown(source), true, source)
  }
  for (const source of ['a <!-- note --> b', 'claim[^1]', '$a_1$', 'x^2^', 'H~2~O', '![cat](https://example.com/cat.png)', '[site](https://example.com "T")', '[site][r]', '<kbd>K</kbd>', '2 \\* 3', 'A &amp; B', 'one  \ntwo']) {
    assert.equal(canEditRenderedMarkdown(source), false, source)
  }
}

export async function testMarkdownViewerInlineEditKeepsCommentsFootnotesAndMath() {
  const paragraph = 'Viewer note <!-- keep me --> claim[^1] with $a_1+b$ and x^2^'
  await runViewerToolbarActionCase({
    activeText: `${paragraph}\n\n[^1]: Citation body`,
    expectedMarkdownSnippet: `${paragraph} typed\n\n[^1]: Citation body`,
    expectedJsonSnippet: null,
    commitAfterAction: true,
    action: async ({ dom, doc }) => {
      const editor = doc.querySelector('[contenteditable="true"]') as HTMLElement
      await act(async () => {
        ;(editor.lastChild as Text).data += ' typed'
        editor.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      })
    },
  })
}

export async function testMarkdownViewerInlineEditSavesHighlightColour() {
  await runViewerToolbarActionCase({
    activeText: 'Viewer note here',
    expectedMarkdownSnippet: '`bg#BBF7D0:Viewer` note here',
    expectedJsonSnippet: null,
    commitAfterAction: true,
    action: async ({ dom, doc, toolbar }) => {
      await pressToolbarControl(dom, toolbar.querySelector('button[aria-label="More"]') as HTMLElement, 2)
      const button = Array.from(doc.querySelectorAll('menu[aria-label="More menu"] button')).find(candidate => candidate.textContent?.trim() === 'Highlight green')
      assert.ok(button, 'expected the green highlight action')
      await pressToolbarControl(dom, button as HTMLElement)
    },
  })
}
