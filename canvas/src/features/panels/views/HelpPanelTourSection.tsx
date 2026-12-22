import React from 'react'
import CollapsibleSection from '@/features/panels/ui/CollapsibleSection'
import { HELP_STEP_COPY } from '@/features/panels/config'
import { buildMainPanelTabKtvRows, loadMainPanelTabKtvRows, type MainPanelTabKtvRow } from '@/features/panels/mainPanelTabDescriptions'
import {
  HelpKtvMutedText,
  HelpKtvRow,
  HelpKtvRows,
  HelpKtvValueStack,
} from './HelpKtvLayout'

interface HelpPanelTourSectionProps {
  collapsed: boolean
  onToggle: (next: boolean) => void
}

export function HelpPanelTourSection({ collapsed, onToggle }: HelpPanelTourSectionProps) {
  const [mainPanelTabRows, setMainPanelTabRows] = React.useState<MainPanelTabKtvRow[]>(() => buildMainPanelTabKtvRows([]))

  React.useEffect(() => {
    let alive = true
    loadMainPanelTabKtvRows().then(rows => {
      if (!alive) return
      setMainPanelTabRows(rows)
    })
    return () => {
      alive = false
    }
  }, [])

  return (
    <CollapsibleSection
      headingAs="h3"
      title={HELP_STEP_COPY.panelTour.title}
      collapsed={collapsed}
      onToggle={onToggle}
    >
      {HELP_STEP_COPY.panelTour.descriptionShort && (
        <section className="agentic-panel-section-description">
          {HELP_STEP_COPY.panelTour.descriptionShort}
        </section>
      )}
      <HelpKtvRows>
        {mainPanelTabRows.map(row => (
          <HelpKtvRow
            key={row.key}
            keyNode={row.label}
            iconKey={row.typeIconKey}
            valueNode={(
              <HelpKtvValueStack>
                <HelpKtvMutedText>{row.value}</HelpKtvMutedText>
              </HelpKtvValueStack>
            )}
          />
        ))}
      </HelpKtvRows>
    </CollapsibleSection>
  )
}
