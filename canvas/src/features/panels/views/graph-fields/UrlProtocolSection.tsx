import { ToggleButton, ToggleButtonGroup } from '@agentic-base/views-react/controls'
import React from 'react'
import type { GraphFieldSettingsResolved, GraphFieldUrlProtocol } from '@/features/graph-fields/graphFields'
import { useGraphStore } from '@/hooks/useGraphStore'
import { KTV_ROW_TEXT_SIZE_FALLBACK_CLASS_NAME } from 'grph-shared/ui/keyTypeValueRows'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import type { UpdateSettings } from '@/features/panels/views/graph-fields/FieldSettingsSections.types'

export function UrlProtocolSection({
  selectedSettings,
  updateSettings,
}: {
  selectedSettings: GraphFieldSettingsResolved
  updateSettings: UpdateSettings
}) {
  const uiPanelKeyValueTextSizeClass = useGraphStore(
    s => s.uiPanelKeyValueTextSizeClass || KTV_ROW_TEXT_SIZE_FALLBACK_CLASS_NAME,
  )
  if (selectedSettings.fieldType !== 'URL') return null

  const setUrlProtocol = (urlProtocol: GraphFieldUrlProtocol) => updateSettings({ urlProtocol })

  return (
    <section className={`rounded border ${UI_THEME_TOKENS.panel.border} ${UI_THEME_TOKENS.panel.bg} p-3`}>
      <section className="flex items-center justify-between">
        <span className={`${uiPanelKeyValueTextSizeClass} ${UI_THEME_TOKENS.text.primary}`}>Protocol</span>
        <span className={`${uiPanelKeyValueTextSizeClass} ${UI_THEME_TOKENS.text.tertiary}`}>{selectedSettings.urlProtocol}</span>
      </section>
      <ToggleButtonGroup aria-label="URL protocol">
        <ToggleButton pressed={selectedSettings.urlProtocol === 'any'}
          onClick={() => setUrlProtocol('any')}
        >
          Any
        </ToggleButton>
        <ToggleButton pressed={selectedSettings.urlProtocol === 'http'}
          onClick={() => setUrlProtocol('http')}
        >
          HTTP
        </ToggleButton>
        <ToggleButton pressed={selectedSettings.urlProtocol === 'https'}
          onClick={() => setUrlProtocol('https')}
        >
          HTTPS
        </ToggleButton>
      </ToggleButtonGroup>
    </section>
  )
}
