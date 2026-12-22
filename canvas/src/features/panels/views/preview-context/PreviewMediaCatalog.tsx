import React from 'react'
import { MediaCatalogLayoutControls } from '@/features/command-menu/MediaCatalogLayoutControls'
import type { CommandMenuRichMediaItem } from '@/lib/command-menu/commandMenuRichMediaInventory'
import { useGraphStore } from '@/hooks/useGraphStore'
import { FloatingPanelCatalogHeader, FloatingPanelCatalogSearchControl, matchesFloatingPanelCatalogSearch, useFloatingPanelCatalogSearch } from '@/lib/ui/floatingPanelCatalogLayout'
import { resolveMediaKindOverlayIcon } from '@/lib/ui/mediaKindOverlayIcon'
import { cn } from '@/lib/utils'
import type { MediaCatalogLayout } from '@/features/command-menu/mediaCatalogTypes'

export default function PreviewMediaCatalog({ items, models = false }: { items: readonly CommandMenuRichMediaItem[]; models?: boolean }) {
  const search = useFloatingPanelCatalogSearch()
  const [layout, setLayout] = React.useState<MediaCatalogLayout>('card')
  const activeKey = useGraphStore(state => state.markdownPreviewActiveMediaKey)
  const setActiveKey = useGraphStore(state => state.setMarkdownPreviewActiveMediaKey)
  const setMermaidFocus = useGraphStore(state => state.setMarkdownPreviewMermaidFocus)
  const visible = items.filter(item => matchesFloatingPanelCatalogSearch(search.normalizedSearchQuery, [item.label, item.kind, item.alt]))
  const select = (item: CommandMenuRichMediaItem) => {
    setMermaidFocus(item.kind === 'mermaid' ? { code: item.code || '', frontmatterConfig: item.mermaidConfig } : null)
    setActiveKey(item.key)
  }
  return (
    <section className="min-w-0 space-y-2" aria-label={models ? 'Preview 3D models' : 'Preview document media'}>
      <FloatingPanelCatalogHeader title={models ? '3D for XR' : 'Media'} subtitle={`${items.length} in current document or selection`} actionsLabel="Preview media layout"
        actions={<MediaCatalogLayoutControls context="preview" layout={layout} onChange={setLayout} />}
        searchControl={<FloatingPanelCatalogSearchControl state={search} id="kg-preview-media-search" buttonLabel="Search preview media" panelLabel="Search preview media" placeholder="Search current media" />} />
      {visible.length ? <ul className="agentic-collection" data-layout={layout} data-columns="2" aria-label="Preview media items">
        {visible.slice(0, 100).map(item => {
          const Icon = resolveMediaKindOverlayIcon(item.kind)
          const thumbnail = item.kind === 'image' ? item.src : item.thumbnailUrl
          return <li key={item.key} className="min-w-0">
            <button type="button" aria-label={`Preview ${item.label}`} aria-pressed={activeKey === item.key} onClick={() => select(item)}
              aria-current={activeKey === item.key ? 'true' : undefined}
              className="agentic-collection-item w-full" data-layout={layout}>
              {thumbnail && layout !== 'list' ? <img src={thumbnail} alt={item.alt || item.label} className={cn("h-20 w-full rounded object-contain", layout === "card" && "agentic-collection-preview")} loading="lazy" decoding="async" /> : <span className={layout === 'list' ? 'agentic-collection-leading' : layout === 'card' ? 'agentic-collection-preview' : undefined}><Icon className="size-5" role="img" aria-label={item.kind} /></span>}
              <span className="grid min-w-0 gap-1"><span className="line-clamp-2 font-medium">{item.label}</span><span className="text-xs">{item.kind} · {item.source === 'markdown' ? `Line ${item.startLine}` : 'Selected node'}</span></span>
            </button>
          </li>
        })}
      </ul> : <p className="agentic-panel-section-description" role="status">{items.length ? 'No current media matches this search.' : models ? 'No 3D models in the current document or selection.' : 'No media in the current document or selection.'}</p>}
      {visible.length > 100 ? <p className="agentic-panel-section-description" role="status">Showing the first 100 matches. Search to narrow the results.</p> : null}
    </section>
  )
}
