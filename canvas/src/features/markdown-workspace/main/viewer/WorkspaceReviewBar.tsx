import React from 'react'
import { ReviewBar, showReviewChange } from 'agentic-design-system/react/viewer'
import { listMarkdownChanges, settleMarkdownChanges, trackMarkdownEdit } from 'grph-shared/markdown/trackedChanges'
import { replaceChangedLines, type ReplaceLineRange } from '@/features/markdown/ui/replaceChangedLines'
import { readChangeAuthor, setTrackedChangeRecording, useTrackedChangeRecording } from '@/features/markdown/ui/trackedChangeMode'

/**
 * While recording, keep what an edit removed and mark what it added. The viewer shows a live draft during an edit, so
 * the comparison is with the text from before the edit began.
 */
export const useTrackedEdits = ({ markdownText, onReplaceLineRange, onInlineEditStateChange }: {
  markdownText: string; onReplaceLineRange?: ReplaceLineRange; onInlineEditStateChange?: (active: boolean) => void
}): { onReplaceLineRange?: ReplaceLineRange; onInlineEditStateChange?: (active: boolean) => void } => {
  const recording = useTrackedChangeRecording(), editing = React.useRef(false), saved = React.useRef(markdownText), latest = React.useRef(markdownText)
  latest.current = markdownText
  React.useLayoutEffect(() => { if (!editing.current) saved.current = markdownText }, [markdownText])
  const reportEditing = React.useCallback((active: boolean) => {
    editing.current = active
    // The draft is gone by the next turn, whether the edit was saved or cancelled.
    if (!active) setTimeout(() => { if (!editing.current) saved.current = latest.current }, 0)
    onInlineEditStateChange?.(active)
  }, [onInlineEditStateChange])
  const replace = React.useCallback<ReplaceLineRange>(args => {
    const before = saved.current.replace(/\r\n?/g, '\n').split('\n').slice(args.startLine - 1, args.endLine).join('\n')
    onReplaceLineRange?.(recording ? { ...args, replacementLines: trackMarkdownEdit(before, args.replacementLines.join('\n'), readChangeAuthor()).markdown.split('\n') } : args)
  }, [onReplaceLineRange, recording])
  return { onReplaceLineRange: onReplaceLineRange && replace, onInlineEditStateChange: reportEditing }
}

/** Tracked changes of the document in the viewer. It shows while recording, or while changes wait for a decision. */
export function WorkspaceReviewBar({ markdownText, replaceLineRange, viewer }: { markdownText: string; replaceLineRange: ReplaceLineRange | undefined; viewer: () => ParentNode | null }) {
  const recording = useTrackedChangeRecording(), changes = React.useMemo(() => listMarkdownChanges(markdownText), [markdownText])
  const settle = React.useCallback((decision: 'accept' | 'reject', index?: number) => {
    if (replaceLineRange) replaceChangedLines(markdownText, settleMarkdownChanges(markdownText, decision, index === undefined ? undefined : [index]), replaceLineRange)
  }, [markdownText, replaceLineRange])
  const select = React.useCallback((index: number) => { const root = viewer(); if (root) showReviewChange(root, index) }, [viewer])
  if (!replaceLineRange || (!recording && changes.length === 0)) return null
  return <ReviewBar changes={changes} tracking={recording} onSettle={settle} onSelect={select} onTrack={setTrackedChangeRecording} />
}
