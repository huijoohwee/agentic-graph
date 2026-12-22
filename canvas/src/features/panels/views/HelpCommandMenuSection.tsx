import React from 'react'
import { CommandMenuReferenceCatalog } from '@/features/command-menu/CommandMenuCatalogPanel'
import CollapsibleSection from '@/features/panels/ui/CollapsibleSection'
import { HELP_STEP_COPY } from '@/features/panels/config'

interface HelpCommandMenuSectionProps {
  collapsed: boolean
  onToggle: (next: boolean) => void
}

export function HelpCommandMenuSection({ collapsed, onToggle }: HelpCommandMenuSectionProps) {

  return (
    <CollapsibleSection
      headingAs="h3"
      title={HELP_STEP_COPY.commandMenu.title}
      collapsed={collapsed}
      onToggle={onToggle}
    >
      {HELP_STEP_COPY.commandMenu.descriptionShort && (
        <section className="agentic-panel-section-description">
          {HELP_STEP_COPY.commandMenu.descriptionShort}
        </section>
      )}
      <CommandMenuReferenceCatalog
        className="max-h-[min(58vh,34rem)]"
        title="Command Menu"
        subtitle="/, @, and # actions"
        compactHeader
      />
    </CollapsibleSection>
  )
}
