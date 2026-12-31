import assert from 'node:assert/strict'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MarkdownBlockContainer } from '@/features/markdown/ui/MarkdownBlockContainer'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'

const settle = async () => { for (let i = 0; i < 3; i += 1) await new Promise(resolve => setTimeout(resolve, 0)) }

const block = (line: number, text: string, onState: (active: boolean) => void) => (
  <MarkdownBlockContainer as="p" highlightClass="" startLine={line} endLine={line} inlineEditable sourceLines={Array(line).fill(text)}
    onReplaceLineRange={() => {}} onInlineEditStateChange={onState} editPresentation="html" editHtmlRender="inline">
    <span>{text}</span>
  </MarkdownBlockContainer>
)

async function withViewer(run: (args: {
  signals: boolean[]
  document: Document
  render: (node: React.ReactNode) => Promise<void>
  editor: () => HTMLElement
}) => Promise<void>) {
  const { dom, restore } = initJsdomHarness('<main></main>')
  const root = createRoot(dom.window.document.querySelector('main')!)
  const render = async (node: React.ReactNode) => { root.render(node); await settle() }
  const signals: boolean[] = []
  const editor = () => dom.window.document.querySelector<HTMLElement>('[data-start-line="5"] [contenteditable="true"]')!
  try {
    await render(block(5, 'Edited', active => { signals.push(active) }))
    dom.window.document.querySelector('[data-start-line="5"]')!
      .dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, clientX: 4, clientY: 4 }))
    await settle()
    assert.equal(signals.at(-1), true, 'opening a block announces the edit')
    await run({ signals, document: dom.window.document, render, editor })
  } finally {
    root.unmount()
    await settle()
    restore()
  }
}

/** Autosave waits for this signal, so losing it loses the edit. */
export async function testInlineEditEndReachesItsViewerWhenAnotherViewerMountsMeanwhile() {
  await withViewer(async ({ signals, document, editor }) => {
    const card = document.body.appendChild(document.createElement('aside'))
    const cardRoot = createRoot(card)
    const cardSignals: boolean[] = []
    cardRoot.render(block(1, 'Card', active => { cardSignals.push(active) }))
    await settle()
    editor().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await settle()
    assert.equal(editor(), null, 'Escape closes the edit')
    assert.equal(signals.at(-1), false)
    assert(!cardSignals.includes(true), 'a card never reports another viewer\'s edit')
    cardRoot.unmount()
  })
}

export async function testInlineEditEndIsAnnouncedWhenItsBlockUnmounts() {
  await withViewer(async ({ signals, render }) => {
    await render(null)
    assert.equal(signals.at(-1), false)
  })
}
