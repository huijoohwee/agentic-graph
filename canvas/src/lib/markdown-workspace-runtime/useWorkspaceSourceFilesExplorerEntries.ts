import { useMemo } from 'react'
import { useSavedFrameEntries } from '@/features/source-files/useSavedFrameEntries'
import { usePdfWorkspaceAssetEntries } from '@/features/source-files/usePdfWorkspaceAssetEntries'
import { useWebsiteAssetEntries } from '@/features/source-files/useWebsiteAssetEntries'
import type { WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'
import {
  projectWorkspaceEntriesToSourceFilesExplorer,
  resolveWorkspaceSourceRootPaths,
} from '@/features/workspace-fs/workspaceSourceRoots'

type WorkspaceSourceFilesExplorerArgs = {
  entries: WorkspaceEntry[]
  chatLocalStorageRootPath: string
  workspaceSyncSettingsRev: number
  activePath: WorkspacePath | null
  activeText: string
  expandedPaths: Set<string>
  enabled: boolean
  search: string
}

export function useWorkspaceSourceFilesExplorerEntries(args: WorkspaceSourceFilesExplorerArgs) {
  const documentEntries = useMemo(() => projectWorkspaceEntriesToSourceFilesExplorer(
    args.entries,
    resolveWorkspaceSourceRootPaths({ chatLocalStorageRootPath: args.chatLocalStorageRootPath }),
  ), [args.entries, args.chatLocalStorageRootPath, args.workspaceSyncSettingsRev])
  const explorerEntries = useMemo(() => {
    if (!args.activePath || !args.activeText) return documentEntries
    let changed = false
    const next = documentEntries.map(entry => {
      if (entry.kind !== 'file' || entry.path !== args.activePath || entry.text === args.activeText) return entry
      changed = true
      return { ...entry, text: args.activeText }
    })
    return changed ? next : documentEntries
  }, [args.activePath, args.activeText, documentEntries])
  const websiteEntries = useWebsiteAssetEntries(explorerEntries, args.expandedPaths, args.enabled, args.search)
  const pdfEntries = usePdfWorkspaceAssetEntries(websiteEntries)
  return useSavedFrameEntries(pdfEntries, args.expandedPaths, args.enabled, args.search)
}
