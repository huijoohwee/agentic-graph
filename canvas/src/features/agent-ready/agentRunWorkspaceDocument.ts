import React from 'react'
import { agentRunInspectionJson } from './agentRunImport'
import { useAgentRunInspection, useAgentRunWorkspace } from './agentRunInspectionStore'
import { agentMissionWorkspace, agentMissionSourceDocument, resolveAgentMissionSource } from './agentMissionWorkspace'
import { agentMissionProjectMarkdown } from './agentMissionProjectModel'
import { useMarkdownPreviewTokens } from '@/features/markdown/ui/useMarkdownPreviewTokens'
import type { MarkdownWorkspaceMainProps } from '@/features/markdown-workspace/main/types'
import { useAgentMissionCodebaseIndex } from './useAgentMissionCodebaseIndex'
const noop = () => {}


/** Read-only document projection for the existing Editor Workspace. No alternate shell. */
export function useAgentRunWorkspaceDocument() {
  const inspection = useAgentRunInspection(), workspace = useAgentRunWorkspace()
  const codebase = useAgentMissionCodebaseIndex(inspection?.trace)
  const projection = React.useMemo(() => agentMissionWorkspace(inspection?.trace, codebase.data), [inspection?.trace, codebase.data])
  const sourcePath = workspace ? resolveAgentMissionSource(inspection?.trace, workspace.source, codebase.data, projection) : null
  const sourceDocument = agentMissionSourceDocument(inspection?.trace, sourcePath, codebase.data)
  const json = sourceDocument ? sourceDocument.text : inspection ? agentRunInspectionJson(inspection.trace, inspection.spanId, inspection.expiresAt)
      : JSON.stringify({ schema: 'agent-run-inspection/v1', authority: false, expiresAt: null, selectedSpanId: null, trace: null }, null, 2)
  const markdown = React.useMemo(() => agentMissionProjectMarkdown(inspection?.trace), [inspection?.trace])

  const jsonSelected = sourcePath?.endsWith('.json') === true
  const tocTokens = useMarkdownPreviewTokens(sourcePath && !jsonSelected ? markdown : '', undefined, sourcePath ?? '', false)
  const mainProps: Partial<MarkdownWorkspaceMainProps> = sourcePath ? {
    passive: true, activeText: jsonSelected ? json : markdown, jsonSourceText: json,
    isMarkdown: !jsonSelected, activeDocumentKey: sourcePath, setActiveText: noop,
    editorTextOverride: null, viewerTextOverride: null, webpageWorkspaceMeta: null, webpageHtmlOverride: null,
    disableEditorMutations: true, disableViewerMutations: true, widgetModeActive: false,
    geoDatasetIntegration: undefined, highlightedLineRange: null, liveTextTailFollowKey: null,
    onSaveAs: undefined, onWebpageChangeView: undefined,
    onEditorCaretLine: noop, onViewerInlineEditStateChange: noop,
    editorUri: `inmemory://agent-run/${encodeURIComponent(inspection?.trace.runId ?? 'unobserved')}/${inspection?.trace.subjectDigest || inspection?.trace.observedAt || 'empty'}${sourcePath}`,
    editorLanguage: jsonSelected ? 'json' : 'markdown',
  } : {}
  return { sourcePath, mainProps, tocTokens }
}
