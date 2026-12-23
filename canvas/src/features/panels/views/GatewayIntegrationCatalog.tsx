import React from 'react'
import { selectIntegrationCatalog, type IntegrationFacet } from 'agentic-gateway/integration-catalog'
import CollapsibleSection from '../ui/CollapsibleSection'

type Props = {
  facets: readonly IntegrationFacet[]
  searchQuery?: string
  collapsed?: boolean
  onToggle?: (collapsed: boolean) => void
  headingAs?: 'h2' | 'h3'
}

export function gatewayCatalogEntries(facets: readonly IntegrationFacet[], query = '') {
  const entries = new Map(facets.flatMap(facet => selectIntegrationCatalog(facet, query)).map(entry => [entry.id, entry]))
  return [...entries.values()]
}

export default function GatewayIntegrationCatalog({
  facets, searchQuery = '', collapsed, onToggle, headingAs = 'h3',
}: Props) {
  const [showAll, setShowAll] = React.useState(false)
  const entries = gatewayCatalogEntries(facets, searchQuery)
  if (!entries.length) return null
  const visible = showAll ? entries : entries.slice(0, 12)
  return (
    <CollapsibleSection headingAs={headingAs} title="Gateway connector contracts" defaultCollapsed={!searchQuery.trim()}
      collapsed={collapsed} onToggle={onToggle}>
      <p className="agentic-panel-section-description">
        Published contracts from Agentic Gateway. Provider availability depends on the host.
      </p>
      <ul className="agentic-panel-section-content space-y-2">
        {visible.map(entry => (
          <li key={entry.id} className="min-w-0 break-words">
            <strong>{entry.title}</strong>
            {entry.description && <p className="agentic-panel-section-description">{entry.description}</p>}
            <small>{entry.facets.filter(facet => facet !== 'integrations').join(' · ')} · {entry.source}</small>
          </li>
        ))}
      </ul>
      {entries.length > 12 && (
        <button type="button" className="agentic-toolbar-item" onClick={() => setShowAll(previous => !previous)}>
          {showAll ? 'Show fewer' : `Show all ${entries.length}`}
        </button>
      )}
    </CollapsibleSection>
  )
}
