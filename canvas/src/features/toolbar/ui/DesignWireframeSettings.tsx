import React from 'react'
import { ActionButton, CollapsibleSection } from 'agentic-design-system/react/panels'
import { useGraphStore } from '@/hooks/useGraphStore'
import { useDesignWireframeSettings } from '@/features/toolbar/hooks/useDesignWireframeSettings'
import { clearWebpageIframeSrcdocCaches } from '@/lib/websites/webpageIframeSrcdoc'
import { clearCachedWebpageLayoutSnapshots } from '@/lib/websites/webpageLayoutCache'
import {
  ResponsiveNumberRow as NumberRow,
  ResponsiveToggleRow as ToggleRow,
} from '@/lib/ui/responsiveControlRows'

export function DesignWireframeSettings(props: { collapsed?: boolean; onToggle?: (collapsed: boolean) => void }) {
  const { settings, setSettings, resetSettings } = useDesignWireframeSettings()
  const bumpDesignWireframeCacheEpoch = useGraphStore(s => s.bumpDesignWireframeCacheEpoch)

  return (
    <CollapsibleSection title="Design wireframe" headingAs="h3" collapsed={props.collapsed} onToggle={props.onToggle} defaultCollapsed={false} stickyHeader={false}>
      <>
        <section className="agentic-panel-section-description">
          Controls for webpage source-url wireframes (layout fidelity, grouping cues, label readability).
        </section>
        <ToggleRow label="Show edges" value={settings.showEdges} onChange={v => setSettings({ showEdges: v })} />
        <ToggleRow label="Show labels" value={settings.showLabelChips} onChange={v => setSettings({ showLabelChips: v })} />
        <ToggleRow label="Show label meta" value={settings.showMetaChips} onChange={v => setSettings({ showMetaChips: v })} />
        <ToggleRow label="Avoid label collisions" value={settings.avoidLabelCollisions} onChange={v => setSettings({ avoidLabelCollisions: v })} />
        <ToggleRow label="Show text preview" value={settings.showTextPreview} onChange={v => setSettings({ showTextPreview: v })} />
        <ToggleRow label="Show media preview" value={settings.showMediaPreview} onChange={v => setSettings({ showMediaPreview: v })} />
        <ToggleRow label="Depth fade" value={settings.depthFade} onChange={v => setSettings({ depthFade: v })} />
        <NumberRow label="Max edges" value={settings.maxEdges} min={0} max={5000} onChange={v => setSettings({ maxEdges: v })} />
        <NumberRow label="Max label chars" value={settings.maxLabelChars} min={8} max={140} onChange={v => setSettings({ maxLabelChars: v })} />
        <section className="pt-1 flex justify-end gap-2">
          <ActionButton
            onClick={() => {
              try { clearCachedWebpageLayoutSnapshots() } catch { void 0 }
              try { clearWebpageIframeSrcdocCaches() } catch { void 0 }
              try { bumpDesignWireframeCacheEpoch() } catch { void 0 }
            }}
          >
            Clear cache
          </ActionButton>
          <ActionButton
            onClick={resetSettings}
          >
            Reset
          </ActionButton>
        </section>
      </>
    </CollapsibleSection>
  )
}
