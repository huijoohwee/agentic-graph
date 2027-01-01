import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { testRendererPanelUsesOneControlPerSetting } from './rendererPanelConsistency.test'
import { ToolbarToolMenuRendererView } from '@/features/toolbar/ToolbarToolMenuRendererView'
import { FloatingPanelBlockLibraryView } from '@/features/toolbar/FloatingPanelBlockLibraryView'
import { CollapsibleSection, ExpandCollapseAllButton, PanelDisclosure, PanelDisclosureGroup, usePanelDisclosureGroup } from 'agentic-design-system/react/panels'

function NestedSectionsFixture({ late = false }: { late?: boolean }) {
  const group = usePanelDisclosureGroup()
  const [native, setNative] = React.useState(true)
  return <PanelDisclosureGroup group={group.group}>
    {group.hasSections && <ExpandCollapseAllButton allCollapsed={group.allCollapsed} onExpandAll={group.expandAll} onCollapseAll={group.collapseAll} />}
    <CollapsibleSection title="Parent" defaultCollapsed>
      <CollapsibleSection title="Nested" defaultCollapsed>Retained nested content</CollapsibleSection>
    </CollapsibleSection>
    <PanelDisclosure id="native-group-section" title="Native" expanded={native} onExpandedChange={setNative}>Native content</PanelDisclosure>
    {late && <CollapsibleSection title="Late">Late content</CollapsibleSection>}
  </PanelDisclosureGroup>
}

function assertSharedPanelOwnership() {
  const copiedChrome = /\bagentic-panel-(?:tab-header|section-(?:header|title|toggle)|expand-collapse-all)\b/
  const controlOverride = /<(?:ExpandCollapseAllButton|CollapsibleSection|PanelDisclosure|SettingsSectionHeader)\b(?:[^>]|=>)*?\b(?:titleExpand|titleCollapse|headerClassName|summaryClassName|fontClassName|titleClassName)\s*=/
  for (const root of ['src', '../gympgrph/src']) {
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (file.includes('__tests__') || !/\.(tsx|css)$/.test(file)) continue
      const text = readFileSync(join(root, file), 'utf8')
      if (file.endsWith('.tsx')) {
        assert.doesNotMatch(text, /className=(?:\{\s*)?["'`][^"'`]*\bagentic-panel-(?:tab-header|section-(?:header|title|toggle)|expand-collapse-all)\b/, file)
        assert.doesNotMatch(text, controlOverride, file)
        if (/^(?:features\/(?:panels|toolbar)\/|lib\/(?:panels|toolbar)\/)|FloatingPanel/.test(file)) {
          assert.doesNotMatch(text, /<SettingsSectionHeader\b(?:[^>]|=>)*?\bactionsClassName\s*=/, file)
        }
      } else if (file !== 'styles/shared-ui-profile.css') {
        // Excluding shared headings from global typography is intentional.
        const css = text.replace(/:not\(:where\(\.agentic-panel-section-title, \.agentic-panel-title\)\)/g, '')
        assert.doesNotMatch(css, copiedChrome, file)
        assert.doesNotMatch(css, /--agentic-(?:panel-[\w-]+|heading-weight|row-height|toolbar-height|font-size-body)\s*:/, file)
      }
    }
  }
}

export async function testFloatingPanelSectionHeadingsAndBulkToggle() {
  assertSharedPanelOwnership()
  await testRendererPanelUsesOneControlPerSetting()
  const { restore } = initJsdomHarness()
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  async function clickBulk(name: string) {
    const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
    assert.ok(button, name)
    await act(async () => button.click())
  }
  function assertSections(expanded: boolean) {
    const toggles = Array.from(host.querySelectorAll<HTMLButtonElement>('button.agentic-panel-section-toggle'))
    assert.ok(toggles.length >= 5)
    for (const toggle of toggles) {
      assert.match(toggle.parentElement!.tagName, /^H[34]$/)
      const body = document.getElementById(toggle.getAttribute('aria-controls')!)
      assert.ok(body, toggle.textContent || 'controlled body')
      assert.equal(toggle.getAttribute('aria-expanded'), String(expanded), toggle.textContent || '')
      assert.equal(body.hidden, !expanded)
      const section = toggle.closest('.agentic-panel-section')
      const duplicateInsets = [...body.querySelectorAll('.agentic-panel-section-body')]
        .filter(inner => inner.closest('.agentic-panel-section') === section)
      assert.equal(duplicateInsets.length, 0, `One shared body inset for ${toggle.textContent}`)
    }
  }
  try {
    for (const [title, panel] of [
      ['Renderer', <ToolbarToolMenuRendererView />],
      ['Block library', <FloatingPanelBlockLibraryView />],
    ] as const) {
      await act(async () => root.render(panel))
      assert.equal(host.querySelector('h2')?.textContent, title)
      await clickBulk('Collapse All')
      assertSections(false)
      // A parent's row gap stacks with the separator supplied by each disclosure.
      const groups = Array.from(host.querySelectorAll('.agentic-panel-section'))
      let stack = groups[0]!.parentElement!
      while (!stack.contains(groups[1]!)) stack = stack.parentElement!
      assert.doesNotMatch(stack.className, /(?:^|\s)(?:gap-(?!x-)|space-y-)\S+/, title)
      if (title === 'Renderer') {
        assert.deepEqual(groups.slice(0, 2).map(section => section.querySelector('h3')?.textContent), ['Graph topology', 'Appearance'])
        assert.equal(stack.parentElement, host.querySelector('.agentic-panel-tab-body'), 'One grid item for contiguous renderer rows')
        assert.ok(!stack.classList.contains('agentic-panel-tab-body'))
        assert.equal(groups[0]!.querySelector('header')?.dataset.agenticSticky, 'true')
      }
      await clickBulk('Expand All')
      assertSections(true)
      const sw = host.querySelector<HTMLButtonElement>('h3 button[aria-controls]')!
      await act(async () => sw.click())
      assert.equal(sw.getAttribute('aria-expanded'), 'false')
      assert.ok(host.querySelector('button[aria-label="Collapse All"]'), 'mixed state can collapse the other sections')
      await clickBulk('Collapse All')
      assertSections(false)
    }
    const { ImmersiveMediaPanelProjection } = await import('@/features/immersive-media/ImmersiveMediaPanelProjection')
    const { CitySimPanelProjection } = await import('@/features/game-city-sim/CitySimPanelProjection')
    await act(async () => root.render(<>
      <ImmersiveMediaPanelProjection surface="camera" />
      <CitySimPanelProjection surface="camera" />
    </>))
    const [source, city] = host.querySelectorAll<HTMLButtonElement>('h3 > .agentic-panel-section-toggle')
    assert.equal(source?.textContent, 'Immersive Camera')
    assert.equal(city?.textContent, 'City framing')
    const mediaBody = document.getElementById(source!.getAttribute('aria-controls')!)!
    const zoomButton = mediaBody.querySelector('button[aria-label="Zoom in immersive Camera"]')!
    assert.ok(zoomButton)
    await act(async () => source!.click())
    assert.ok(mediaBody.hidden)
    assert.equal(city!.getAttribute('aria-expanded'), 'true')
    await act(async () => source!.click())
    assert.equal(mediaBody.hidden, false)
    assert.equal(mediaBody.querySelector('button[aria-label="Zoom in immersive Camera"]'), zoomButton, 'folding preserves the mounted controls')
    await act(async () => root.render(<NestedSectionsFixture />))
    const nativeSummary = host.querySelector('details > summary')!
    assert.ok(nativeSummary.classList.contains('agentic-panel-disclosure-summary'))
    assert.equal(nativeSummary.querySelector('svg.agentic-disclosure-chevron')?.getAttribute('aria-hidden'), 'true')
    await clickBulk('Collapse All')
    await clickBulk('Expand All')
    assert.equal([...host.querySelectorAll('.agentic-panel-section-toggle')].find(button => button.textContent === 'Nested')?.getAttribute('aria-expanded'), 'true')
    assert.equal(host.querySelector('details')?.open, true)
    await clickBulk('Collapse All')
    await act(async () => root.render(<NestedSectionsFixture late />))
    const late = [...host.querySelectorAll('.agentic-panel-section-toggle')].find(button => button.textContent === 'Late')
    assert.equal(late?.getAttribute('aria-expanded'), 'false', 'late sections follow the last bulk action')
    await clickBulk('Expand All')
    assert.equal(late?.getAttribute('aria-expanded'), 'true')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    restore()
  }
}
