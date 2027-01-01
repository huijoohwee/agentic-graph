import React from 'react'
import { createRoot } from 'react-dom/client'

import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { MarkdownDataViewTableView } from '@/features/markdown/ui/MarkdownDataViewTableView'
import { openImageSketch } from '@/features/graph-editor/ImageSketchReview'
import type { MarkdownDataView } from '@/features/markdown/ui/markdownDataViewModel'

async function until<T>(read: () => T | null | undefined | false, missing: string): Promise<T> {
  for (let i = 0; i < 60; i += 1) {
    await new Promise<void>(resolve => { setTimeout(resolve, 0) })
    const found = read()
    if (found) return found
  }
  throw new Error(missing)
}
function equal(actual: unknown, expected: unknown, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

/** The Markdown table resizes its columns with the shared edge, by pointer and by keyboard. */
export async function testMarkdownTableUsesTheSharedColumnEdge() {
  const { dom, restore } = initJsdomHarness()
  const { document: doc, Event, KeyboardEvent, MouseEvent } = dom.window
  const container = doc.createElement('section')
  doc.body.appendChild(container)
  const root = createRoot(container as unknown as HTMLElement)
  try {
    const view: MarkdownDataView = {
      columns: [{ id: 'col_0', name: 'Title', kind: 'text' }, { id: 'col_1', name: 'Owner', kind: 'text' }],
      rows: [{ id: 'row_0', cells: ['Hello', 'Ana'] }], titleColumnId: 'col_0', groupByColumnId: null,
    }
    root.render(React.createElement(MarkdownDataViewTableView, { view, canMutate: true, onUpdateCell: () => void 0 }))
    const edges = () => [...container.querySelectorAll<HTMLElement>('.agentic-column-resize-handle[role="separator"]')]
    const edge = await until(() => edges()[0], 'The shared column edge is missing')
    equal([edge.getAttribute('aria-label'), edge.getAttribute('aria-valuemin'), edge.getAttribute('aria-valuemax')], ['Resize column', '72', '720'], 'The edge keeps its name and limits')
    const width = () => Number(edges()[0].getAttribute('aria-valuenow')), before = width(), other = edges()[1].getAttribute('aria-valuenow')

    edge.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await until(() => width() === before + 16, 'An arrow key did not widen the column')

    edge.setPointerCapture = () => void 0
    const point = (type: string, clientX: number) => edge.dispatchEvent(new MouseEvent(type, { clientX, button: 0, bubbles: true, cancelable: true }))
    point('pointerdown', 100); point('pointermove', 140); point('pointerup', 140)
    await until(() => width() === before + 56, 'A drag did not widen the column')
    point('pointerdown', 100); point('pointermove', 5000); edge.dispatchEvent(new Event('pointercancel', { bubbles: true }))
    await until(() => width() === before + 56, 'A cancelled drag did not restore the width')
    equal(edges()[1].getAttribute('aria-valuenow'), other, 'The other column keeps its width')
  } finally {
    root.unmount()
    restore()
  }
}

/** Image to Sketch keeps its content in the shared frame, opens once, and cleans up when it closes. */
export async function testImageSketchUsesTheSharedDialog() {
  const { dom, restore } = initJsdomHarness()
  const doc = dom.window.document
  const dialogs = () => [...doc.querySelectorAll<HTMLDialogElement>('dialog')]
  const proto = dom.window.HTMLDialogElement.prototype, place = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: dom.window.location })
  // jsdom has the element but not its modal methods.
  proto.showModal = function showModal() { this.setAttribute('open', '') }
  proto.close = function close() { if (this.hasAttribute('open')) { this.removeAttribute('open'); this.dispatchEvent(new dom.window.Event('close')) } }
  try {
    openImageSketch()
    openImageSketch()
    const cancel = await until(() => doc.querySelector<HTMLButtonElement>('dialog [data-agentic-dialog-close]'), 'The dialog has no shared close button')
    const [dialog, ...rest] = dialogs()
    equal([rest.length, dialog.className, dialog.dataset.size, dialog.getAttribute('aria-label'), dialog.open], [0, 'agentic-dialog-shell', 'wide', 'Image to Sketch', true], 'One dialog opens in the shared frame')
    equal([cancel.textContent, cancel.disabled, dialog.querySelector('.agentic-dialog-shell__title')?.textContent], ['Cancel', false, 'Image to Sketch'], 'The heading and Cancel stay')
    cancel.click()
    await until(() => dialogs().length === 0, 'A closed dialog stayed in the page')
    openImageSketch()
    await until(() => dialogs().length === 1, 'The dialog did not open again')
    dialogs()[0].close()
  } finally {
    await new Promise<void>(resolve => { setTimeout(resolve, 0) })
    if (place) Object.defineProperty(globalThis, 'location', place)
    else Reflect.deleteProperty(globalThis, 'location')
    restore()
  }
}
