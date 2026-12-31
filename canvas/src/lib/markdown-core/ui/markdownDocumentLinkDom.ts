import type React from 'react'
import type { MarkdownDocumentLinks } from '@/features/markdown-explorer/documentLinksContext'
import { computeViewerScrollTopForElement, readViewerScrollPaddingTopPx } from '@/features/markdown-workspace/markdownScrollUtils'

export const DOCUMENT_LINK_ATTR = 'data-kg-document-link'
/** The href as authored; `href` holds the browser-resolvable projection of it. */
export const SOURCE_HREF_ATTR = 'data-kg-source-href'

export const decodeHash = (href: string): string => {
  try {
    return decodeURIComponent(href.slice(1))
  } catch {
    return href.slice(1)
  }
}

/** Serialized edits must carry the authored destination, never the rendered one. */
export function restoreSourceHrefsInPlace(root: HTMLElement): void {
  root.querySelectorAll(`a[${SOURCE_HREF_ATTR}]`).forEach(link => {
    link.setAttribute('href', link.getAttribute(SOURCE_HREF_ATTR) || '')
    link.removeAttribute(SOURCE_HREF_ATTR)
  })
}

function scrollToSection(viewer: HTMLElement, id: string): boolean {
  const section = Array.from(viewer.querySelectorAll<HTMLElement>('[id]')).find(el => el.id === id)
  if (!section) return false
  const top = computeViewerScrollTopForElement({
    viewerTopPx: viewer.getBoundingClientRect().top,
    viewerScrollTopPx: viewer.scrollTop,
    elementTopPx: section.getBoundingClientRect().top,
    scrollPaddingTopPx: readViewerScrollPaddingTopPx(viewer),
  })
  if (typeof viewer.scrollTo === 'function') viewer.scrollTo({ top, behavior: 'smooth' })
  else viewer.scrollTop = top
  return true
}

/**
 * Follows a document or section link from a plain click. Modified clicks and links inside an
 * open editor keep their existing owner, so a block holding a link stays editable.
 */
export function followMarkdownDocumentLink(event: React.MouseEvent<HTMLElement>, links: MarkdownDocumentLinks | null): boolean {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  const anchor = (event.target as Element | null)?.closest?.(`a[${DOCUMENT_LINK_ATTR}],a[href^="#fn"]`)
  if (!anchor || anchor.closest('[contenteditable="true"]')) return false
  const href = anchor.getAttribute('href') || ''
  const link = links?.resolve(anchor.getAttribute(SOURCE_HREF_ATTR) || href)
  if (link) links?.open(link)
  else if (!scrollToSection(event.currentTarget, decodeHash(href))) return false
  event.preventDefault()
  event.stopPropagation()
  return true
}
