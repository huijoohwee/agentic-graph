import React from 'react'
import { toWorkspaceDataViewLayout } from '@/features/workspace-table/workspaceEditorMode'
import { getWorkspaceEditorModeLabel } from '@/features/workspace-table/workspaceEditorModePresentation'
import { useGraphStore } from '@/hooks/useGraphStore'
import { defaultWorkspaceDataViewConfig, buildWorkspaceDataViewScopeKey, readWorkspaceDataViewConfig, type WorkspaceDataViewConfig } from './workspaceDataViewConfig'
import { useSavedWorkspaceDataView } from './useSavedWorkspaceDataView'
import type { DataViewCandidate } from './markdownWorkspaceDataViewCandidates'
import type { MarkdownWorkspaceDerivedViewerMode } from './MarkdownWorkspaceDerivedViewer'

export function useWorkspaceDataViewConfig(selected: DataViewCandidate | null, activeDocumentPath: string | null | undefined,
  viewerMode: MarkdownWorkspaceDerivedViewerMode, ephemeral = false, canvasDataViewSurface?: 'standalone' | 'embedded') {
  const layout = toWorkspaceDataViewLayout(viewerMode)
  const fallback = defaultWorkspaceDataViewConfig({ title: layout === 'table' ? 'Table View' : getWorkspaceEditorModeLabel(layout), layout, groupByColumnId: selected?.view.groupByColumnId ?? null })
  if (viewerMode === 'multiDimTable') fallback.graphEnabled = true
  const saved = useSavedWorkspaceDataView({ activeDocumentPath: activeDocumentPath ?? null, tableId: selected?.id ?? null, ephemeral,
    fallback,
  })
  const commitViewConfig = React.useCallback((next: WorkspaceDataViewConfig) => {
    saved.setViewConfig(next)
    if (!ephemeral && !canvasDataViewSurface && (saved.viewConfig?.graphEnabled === true) !== (next.graphEnabled === true)) useGraphStore.getState().setMultiDimTableModeEnabled(next.graphEnabled === true)
  }, [saved.setViewConfig, saved.viewConfig?.graphEnabled, ephemeral, canvasDataViewSurface])
  const appliedIntent = React.useRef('')
  React.useEffect(() => {
    // Embedded views follow the document's saved layout without applying a canvas renderer change on mount.
    if (canvasDataViewSurface === 'embedded' || !selected || !saved.viewConfig) return
    const scope = { activeDocumentPath: activeDocumentPath ?? null, tableId: selected.id }
    const intent = `${buildWorkspaceDataViewScopeKey(scope)}:${viewerMode}`
    if (appliedIntent.current === intent) return
    appliedIntent.current = intent
    const current = ephemeral ? saved.viewConfig : readWorkspaceDataViewConfig({ ...scope, fallback: saved.viewConfig })
    if (!current.recoveryError && current.layout !== layout) saved.setViewConfig({ ...current, layout })
  }, [selected?.id, activeDocumentPath, viewerMode, layout, saved.viewConfig, saved.setViewConfig, ephemeral, canvasDataViewSurface])
  return { ...saved, commitViewConfig }
}
