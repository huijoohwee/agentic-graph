import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { ImmersiveMediaPanelProjection } from '@/features/immersive-media/ImmersiveMediaPanelProjection'
import { PanelKeyTypeCheckboxValueRow } from '@/features/panels/ui/PanelKeyTypeCheckboxValueRow'

export async function testPanelTabsOfferEachActionOnce() {
  const { restore } = initJsdomHarness()
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    for (const surface of ['animation', 'camera'] as const) {
      await act(async () => root.render(<ImmersiveMediaPanelProjection surface={surface} />))
      for (const [action, expected] of [['Intro', 1], ['Transition', 1], ['Reset', 1], ['Zoom', 2]] as const) {
        const found = [...host.querySelectorAll('button')].filter(button => button.textContent?.trim().startsWith(action))
        assert.equal(found.length, expected, `${surface} repeats ${action}`)
        assert.ok(found.every(button => button.classList.contains('agentic-action')), `${action} is a shared action`)
      }
    }
    const changes: boolean[] = []
    await act(async () => root.render(
      <PanelKeyTypeCheckboxValueRow keyNode="Starfield" checked={false} onChange={next => changes.push(next)} />,
    ))
    const control = host.querySelector<HTMLInputElement>('input[role="switch"]')!
    assert.equal(document.getElementById(control.getAttribute('aria-labelledby')!)?.textContent, 'Starfield')
    await act(async () => control.click())
    assert.deepEqual(changes, [true])
    // Without a target, a click inside the panel cannot be annotated.
    assert.match(readFileSync(resolve(process.cwd(), 'src/features/strybldr/StrybldrTimelineBottomPanel.tsx'), 'utf8'), /selectionTarget="graph-bottom-panel"/)
  } finally {
    await act(async () => root.unmount())
    restore()
  }
}
