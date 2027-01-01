import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { buildDocumentFromMarkdown, checkDocument, openDocument, readDocumentAsMarkdown } from 'grph-shared/document/index'
import { replaceMarkdownLineRange } from 'grph-shared/markdown/lineEditing'
import { setTrackedChangeRecording } from '@/features/markdown/ui/trackedChangeMode'
import { MarkdownWorkspaceViewerSurface } from '@/features/markdown-workspace/main/viewer/MarkdownWorkspaceViewerSurface'
import { replaceChangedLines } from '@/features/markdown/ui/replaceChangedLines'
import { useTrackedEdits } from '@/features/markdown-workspace/main/viewer/WorkspaceReviewBar'
import { convertOfficeFiles } from '@/features/markdown-workspace/workspaceImport/localImportOffice'
import { isSupportedWorkspaceImportFile } from '@/features/markdown-workspace/workspaceImport/localImportFormats'
import { readFastInlineMarkdownDraft } from '@/lib/markdown-core/ui/markdownBlockContainerCore.inlineDraftSerialization'
import { hasLaunchDropdownExportActions } from '@/lib/toolbar/LaunchDropdownExportMenu'
import { WORKSPACE_EXPORT_MENU_ITEMS } from '@/lib/toolbar/exportMenuSsot'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

const SOURCE = '# Offer\n\nCloses in <del data-author="Ana" datetime="2027-01-01T08:00:00Z">March</del><ins data-author="Ana" datetime="2027-01-01T08:00:00Z">April</ins>, as ~~never~~ agreed.\n\nLast line.'
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 20, 0, 0, 0, 10, 8, 2, 0, 0, 0, 0, 0, 0, 0])

const mountViewer = async (start: string, run: (view: { container: HTMLElement; text: () => string; click: (label: string) => Promise<void> }) => Promise<void>) => {
  const { dom, restore } = initJsdomHarness(), container = dom.window.document.createElement('div')
  dom.window.document.body.append(container)
  dom.window.Element.prototype.scrollIntoView ??= () => undefined
  const root = createRoot(container)
  let current = start
  // Like the workspace, this shows the draft while someone types and the saved text again afterwards.
  const Host = () => {
    const [text, setText] = React.useState(start), [draft, setDraft] = React.useState<string | null>(null)
    current = text
    return <MarkdownWorkspaceViewerSurface markdownText={draft ?? text} onInlineDraftTextChange={next => setDraft(next)} onInlineEditStateChange={active => { if (!active) setDraft(null) }} activeDocumentPath="/docs/offer.md" highlightedLineRange={null} markdownWordWrap markdownTextHighlight={false}
      uiPanelTextFontClass="" uiPanelMonospaceTextClass="" markdownTokenStoreSync={false} onReplaceLineRange={range => setText(now => replaceMarkdownLineRange({ markdownText: now, ...range }))} />
  }
  const click = async (label: string) => {
    const button = [...container.querySelectorAll('button')].find(node => node.textContent === label)
    assert.ok(button, `no "${label}" button`)
    await act(async () => { button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  }
  try {
    await act(async () => { root.render(<Host />) })
    await run({ container, text: () => current, click })
  } finally {
    await act(async () => { setTrackedChangeRecording(false); root.unmount() })
    container.remove()
    restore()
  }
}

export async function testWordViewerShowsAndSettlesTrackedChanges() {
  await mountViewer(SOURCE, async ({ container, text, click }) => {
    const marks = [...container.querySelectorAll('[data-agentic-change]')].map(node => [node.tagName, node.textContent, node.getAttribute('data-author')])
    assert.deepEqual(marks, [['DEL', 'March', 'Ana'], ['INS', 'April', 'Ana']], 'plain strikethrough is not a tracked change')
    assert.match(container.querySelector('ins')!.getAttribute('title') ?? '', /^Ana added, /)
    assert.match(container.textContent ?? '', /1 of 2: Ana deleted “March”/)
    await click('Next')
    assert.equal(container.querySelector('[data-agentic-current]')?.textContent, 'April')
    await click('Reject')
    assert.match(text(), /<del [^>]*>March<\/del>, as/)
    await click('Reject all')
    assert.equal(text(), '# Offer\n\nCloses in March, as ~~never~~ agreed.\n\nLast line.')
    assert.equal(container.querySelector('.agentic-review-bar'), null, 'the bar leaves with the last change')
    await act(async () => { setTrackedChangeRecording(true) })
    assert.match(container.textContent ?? '', /No tracked changes/)
  })
}

export async function testWordViewerRecordsWhatSomeoneTypes() {
  const { dom, restore } = initJsdomHarness(), root = createRoot(dom.window.document.body.appendChild(dom.window.document.createElement('div')))
  const saved = 'First line.\n\nFinal words.', calls: string[][] = []
  let edits: ReturnType<typeof useTrackedEdits> = {}
  const Probe = ({ text }: { text: string }) => { edits = useTrackedEdits({ markdownText: text, onReplaceLineRange: range => calls.push(range.replacementLines) }); return null }
  const show = (text: string) => act(async () => { root.render(<Probe text={text} />) })
  const save = (words: string) => edits.onReplaceLineRange!({ startLine: 3, endLine: 3, replacementLines: [words] })
  try {
    await show(saved)
    save('Final words, plain.')
    await act(async () => { setTrackedChangeRecording(true) })
    // The viewer shows the draft while someone types, so the draft must not count as the old text.
    await act(async () => { edits.onInlineEditStateChange!(true) })
    await show('First line.\n\nFinal words. Signed.')
    save('Final words. Signed.')
    await act(async () => { edits.onInlineEditStateChange!(false); await new Promise(resolve => setTimeout(resolve, 5)) })
    save('Final words. Signed. Sealed.')
  } finally { await act(async () => { setTrackedChangeRecording(false); root.unmount() }); restore() }
  const plain = calls.map(([line]) => line!.replace(/ data-author="Reviewer" datetime="[\dT:-]+Z"/g, ''))
  assert.deepEqual(plain, ['Final words, plain.', 'Final words. <ins>Signed.</ins>', 'Final words. Signed. <ins>Sealed.</ins>'])
}

export function testWordViewerEditsKeepTheAuthorOfAChange() {
  const { dom, restore } = initJsdomHarness()
  try {
    const block = dom.window.document.createElement('p')
    block.innerHTML = 'Closes in <del data-agentic-change="delete" data-author="Ana &amp; Co" datetime="2027-01-01">March</del><ins data-agentic-change="insert">April <strong>1</strong></ins> and <del>gone</del>'
    assert.equal(readFastInlineMarkdownDraft(block, 'inline'), 'Closes in <del data-author="Ana &amp; Co" datetime="2027-01-01">March</del><ins>April **1**</ins> and ~~gone~~')
  } finally { restore() }
  const calls: unknown[] = []
  replaceChangedLines('a\nb\nc', 'a\nB\nc', call => calls.push(call))
  replaceChangedLines('a\nc', 'a\nb\nc', call => calls.push(call))
  replaceChangedLines('same', 'same', call => calls.push(call))
  assert.deepEqual(calls, [{ startLine: 2, endLine: 2, replacementLines: ['B'] }, { startLine: 1, endLine: 1, replacementLines: ['a', 'b'] }])
}

export async function testWordFilesImportAsEditableMarkdown() {
  const markdown = `${SOURCE}\n\n![Logo](logo.png)`, built = buildDocumentFromMarkdown({ markdown, assets: { 'logo.png': PNG } })
  const word = new File([built.bytes], 'Offer letter.docx'), folder = new File([built.bytes], 'b.docx'), other = new File(['x'], 'notes.md'), broken = new File(['x'], 'broken.docx')
  Object.defineProperty(folder, 'webkitRelativePath', { value: 'team/b.docx' })
  assert.ok(isSupportedWorkspaceImportFile(word))
  const { files, failed } = await convertOfficeFiles([word, other, broken, folder])
  assert.deepEqual(files.map(file => file.name), ['Offer letter.md', 'notes.md', 'b.md'])
  assert.equal(files[2]!.webkitRelativePath, 'team/b.md')
  assert.deepEqual(failed.map(entry => entry.name), ['broken.docx'])
  const text = await files[0]!.text()
  assert.match(text, /<ins data-author="Ana" datetime="2027-01-01T08:00:00Z">April<\/ins>/)
  assert.match(text, /!\[Logo\]\[image1\.png\]/)
  assert.match(text, /\n\[image1\.png\]: data:image\/png;base64,\S+\n$/)
  // What was imported can be saved as Word again, picture included.
  const again = readDocumentAsMarkdown(buildDocumentFromMarkdown({ markdown: text }).bytes)
  assert.deepEqual(again.assets['image1.png'], PNG)
}

export function testWordExportIsInTheMenuAndTakesDashboards() {
  assert.ok(WORKSPACE_EXPORT_MENU_ITEMS.some(item => item.id === 'docx' && item.menuLabel.includes('.docx')))
  assert.ok(hasLaunchDropdownExportActions({ docx: () => undefined }))
  const data = `snapshot: ${'x'.repeat(900_000)}`
  const dashboard = `---\n${data}\n---\n\n# Mission dashboard\n\n<!-- dashboard:generated:start -->\n## Resources\n\n| Resource | Value |\n| --- | ---: |\n| CPU | 0 |\n<!-- dashboard:generated:end -->`
  const built = buildDocumentFromMarkdown({ markdown: dashboard })
  assert.deepEqual([built.headingCount, built.tableCount, built.findings], [2, 1, []])
  assert.deepEqual(checkDocument(openDocument(built.bytes)), [])
  assert.ok(built.bytes.length < 40_000, 'the stored snapshot stays out of the file')
}

export async function testWordViewerDrawsNestedListsInsideTheirItem() {
  await mountViewer('- One\n  more words\n   - Inside\n- Two', async ({ container }) => {
    const [item, inside, two] = [...container.querySelectorAll('li[data-kg-list-item-index]')]
    const own = [...item!.children].find(node => /^One/.test(node.textContent ?? ''))
    assert.equal(own?.textContent, 'Onemore words', `the words of an item sit beside its marker: ${item!.innerHTML.replace(/ (?:class|style|data-[\w-]+)="[^"]*"/g, '').slice(0, 400)}`)
    assert.equal(own!.tagName, 'SPAN')
    assert.ok(item!.contains(inside!) && !item!.contains(two!))
    assert.equal(inside!.textContent, 'Inside')
    assert.ok(inside!.closest('.ps-6'), 'a nested list starts one step in')
  })
}
