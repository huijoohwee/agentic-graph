import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { ToolbarToolMenuRendererView } from '@/features/toolbar/ToolbarToolMenuRendererView'
import { announceDrawnMove, onDrawnMove } from '@/components/GraphCanvas/layers/nodeSketch'
import { useGraphStore } from '@/hooks/useGraphStore'

export async function testRendererPanelUsesOneControlPerSetting() {
  const { restore } = initJsdomHarness()
  const before = useGraphStore.getState()
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let moves = 0
  const release = onDrawnMove(() => { moves += 1 })
  try {
    useGraphStore.setState({ canvasRenderMode: '2d', canvas2dRenderer: 'd3' })
    await act(async () => root.render(<ToolbarToolMenuRendererView />))

    const switchNamed = (name: string) => [...host.querySelectorAll<HTMLInputElement>('input[role="switch"]')]
      .find(input => document.getElementById(input.getAttribute('aria-labelledby') || '')?.textContent === name)
    for (const name of ['Animate', 'Orbit animate']) assert.ok(switchNamed(name), `${name} uses the shared switch`)
    const orbit = switchNamed('Orbit animate')!
    const wasOn = orbit.checked
    await act(async () => orbit.click())
    assert.equal(useGraphStore.getState().schema.layout?.forces?.radialOrbitEnabled, !wasOn)

    for (const input of host.querySelectorAll('input[type="number"]')) {
      const row = input.closest('.agentic-ktv-row')
      assert.ok(row?.querySelector('.agentic-ktv-type [aria-label="Number"]'), `${row?.textContent} shows the number type`)
    }

    assert.equal(host.querySelector('nav[aria-label="Graph editor tools"]'), null, 'the canvas owns the graph tools')
    await act(async () => root.render(null))
    announceDrawnMove({ id: 'n', x: 0, y: 0 } as Parameters<typeof announceDrawnMove>[0])
    assert.equal(moves, 1, 'closing the panel leaves the canvas move handler in place')
  } finally {
    release()
    await act(async () => root.unmount())
    useGraphStore.setState({ canvasRenderMode: before.canvasRenderMode, canvas2dRenderer: before.canvas2dRenderer, schema: before.schema })
    restore()
  }
}
