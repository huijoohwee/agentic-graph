import React from 'react'
import { MarkdownDocumentLinksContext } from '@/features/markdown-explorer/documentLinksContext'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { parseMarkdownSectionHref } from 'grph-shared/markdown/wikiLinks'
import { DOCUMENT_LINK_ATTR, SOURCE_HREF_ATTR } from './markdownDocumentLinkDom'

type MarkdownDocumentAnchorProps = {
  href: string
  sourceHref: string
  anchor: { target?: string; rel?: string; className: string }
  children: React.ReactNode
}

export function MarkdownDocumentAnchor({ href, sourceHref, anchor, children }: MarkdownDocumentAnchorProps) {
  const link = React.useContext(MarkdownDocumentLinksContext)?.resolve(sourceHref) || null
  // Block ids keep their literal caret, so `#^id` matches the rendered anchor id.
  const anchorId = href.startsWith('#') ? parseMarkdownSectionHref(href) : ''
  const caretHref = anchorId.startsWith('^') ? `#${anchorId}` : ''
  const setCaretHref = React.useCallback((el: HTMLAnchorElement | null) => {
    if (caretHref) el?.setAttribute('href', caretHref)
  }, [caretHref])
  const missing = link?.kind === 'missing'
  return (
    <a
      href={href || undefined}
      target={anchor.target}
      rel={anchor.rel}
      className={missing ? `${anchor.className} ${UI_THEME_TOKENS.text.tertiary} decoration-wavy` : anchor.className}
      title={!link ? undefined : missing ? `No page named “${link.label}” in this workspace` : link.path}
      ref={setCaretHref}
      {...{
        [DOCUMENT_LINK_ATTR]: link?.kind || (href.startsWith('#') ? 'section' : undefined),
        [SOURCE_HREF_ATTR]: sourceHref !== href ? sourceHref : undefined,
      }}
    >
      {children}
    </a>
  )
}
