import { createContext } from 'react'
import type { WorkspaceDocumentLink } from './documentLinks'

/** Supplied by a host that owns document navigation; other Markdown surfaces leave links to the browser. */
export type MarkdownDocumentLinks = {
  resolve: (sourceHref: string) => WorkspaceDocumentLink | null
  open: (link: WorkspaceDocumentLink) => void
}

export const MarkdownDocumentLinksContext = createContext<MarkdownDocumentLinks | null>(null)
