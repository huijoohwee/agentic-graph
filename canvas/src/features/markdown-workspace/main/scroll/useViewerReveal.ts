import React from 'react'
import { scrollToLineInViewer } from '../../markdownScrollUtils'

/** A document opened at a location. `ready` turns true once its own text is loaded and `line` is final. */
export type MarkdownWorkspaceViewerReveal = {
  key: number
  documentKey: string
  line: number | null
  ready: boolean
}

export function useViewerReveal(args: {
  viewerEl: HTMLElement | null
  activeDocumentKey: string
  reveal: MarkdownWorkspaceViewerReveal | null | undefined
}) {
  const { viewerEl, activeDocumentKey, reveal } = args
  const settledKeyRef = React.useRef(0)
  React.useEffect(() => {
    if (!reveal?.ready || !viewerEl || reveal.key === settledKeyRef.current || reveal.documentKey !== activeDocumentKey) return
    settledKeyRef.current = reveal.key
    if (reveal.line) scrollToLineInViewer(viewerEl, reveal.line)
    else viewerEl.scrollTop = 0
  }, [activeDocumentKey, reveal, viewerEl])
}
