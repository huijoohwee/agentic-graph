import { useMarkdownSourceFileDnD } from './useMarkdownSourceFileDnD'
import { useMarkdownSourceFilesRowProps } from './useMarkdownSourceFilesRowProps'

export function useMarkdownSourceFilesPanelView(args: {
  expandedSourceFolderPaths: ReadonlySet<string>
  selectedSourceFolderPath: string
  iconClassName: string
  canWrite: boolean
  onSelectFolder: (path: string) => void
  onSelectFile: (args: { fileId: string; path: string }) => void
  onDeleteFile?: (path: string) => void | Promise<void>
  onReorderSourceFiles?: (fromId: string, toId: string) => void
  onAfterReorderSourceFiles?: () => void
}) {
  const {
    expandedSourceFolderPaths,
    selectedSourceFolderPath,
    iconClassName,
    canWrite,
    onSelectFolder,
    onSelectFile,
    onDeleteFile,
    onReorderSourceFiles,
    onAfterReorderSourceFiles,
  } = args
  const {
    dragOverSourceFileId,
    handleDragLeave,
    handleDragOver,
    handleDragStart,
    handleDrop,
    clearDragState,
  } = useMarkdownSourceFileDnD({
    onReorderSourceFiles,
    onAfterReorderSourceFiles,
  })

  const buildRowProps = useMarkdownSourceFilesRowProps({
    expandedSourceFolderPaths,
    selectedSourceFolderPath,
    dragOverSourceFileId,
    iconClassName,
    canWrite,
    onSelectFolder,
    onSelectFile,
    onDeleteFile,
    handleDragStart,
    handleDragOver,
    handleDrop,
    handleDragLeave,
    clearDragState,
  })

  return {
    buildRowProps,
  }
}
