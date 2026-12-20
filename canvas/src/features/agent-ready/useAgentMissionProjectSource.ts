import React from 'react'
import { useGraphStore } from '@/hooks/useGraphStore'
import { useMarkdownExplorerStore } from '@/features/markdown-explorer/store'
import { projectWorkspaceSource } from './agentMissionProjectSource'

/** Keep the projection bound to the actual selected document, including local edits. */
export function useAgentMissionProjectSource(enabled: boolean) {
  const path = useMarkdownExplorerStore(state => enabled ? state.activePath : null)
  const name = useGraphStore(state => enabled ? state.markdownDocumentName : null)
  const text = useGraphStore(state => enabled ? state.markdownDocumentText : null)
  return React.useMemo(() => enabled ? projectWorkspaceSource(path, name, text) : null, [enabled, path, name, text])
}
