import { readAgenticGraphStorageCanvasRoomConfig } from '@/lib/storage/agentic-graph-storage-canvas-room-client'
import { useAgenticGraphStorageCollaborationRuntime } from '@/features/collaboration/use-agentic-graph-storage-collaboration-runtime'
import { useP2PCollaborationRuntime } from '@/features/collaboration/useP2PCollaborationRuntime'

type SetActiveMarkdownDocument = (args: {
  name: string
  text: string
  applyToGraph?: boolean
  autoEnableFrontmatter?: boolean
  applyViewPreset?: boolean
  normalizeMermaidMmd?: boolean
}) => Promise<boolean>

type SetActiveText = (text: string) => void

export async function applyRemoteDocumentToMarkdownWorkspace(args: {
  activeDocumentKey: string | null
  documentKey: string
  text: string
  setActiveMarkdownDocument: SetActiveMarkdownDocument
  setActiveText: SetActiveText
  userEditedActiveTextRef?: { current: boolean }
}): Promise<boolean> {
  const isActiveDocument = String(args.activeDocumentKey || '').trim() === String(args.documentKey || '').trim()
  // A remote edit is an unsaved edit: unmarked, the saved file is reloaded over it.
  const editedRef = isActiveDocument ? args.userEditedActiveTextRef : undefined
  const wasEdited = editedRef?.current ?? false
  if (editedRef) editedRef.current = true
  const applied = await args.setActiveMarkdownDocument({
    name: args.documentKey,
    text: args.text,
    applyToGraph: true,
    normalizeMermaidMmd: false,
    autoEnableFrontmatter: false,
    applyViewPreset: false,
  })
  if (applied === false) {
    if (editedRef) editedRef.current = wasEdited
  } else if (isActiveDocument) {
    args.setActiveText(args.text)
  }
  return applied
}

export const useMarkdownWorkspaceCollaborationRuntimeBridge = (args: {
  active: boolean
  activeDocumentKey: string | null
  activeText: string
  setActiveMarkdownDocument: SetActiveMarkdownDocument
  setActiveText: SetActiveText
  revealLineInEditor: (line: number) => void
  userEditedActiveTextRef: { current: boolean }
}) => {
  const hasAuthenticatedStorageRoom = Boolean(readAgenticGraphStorageCanvasRoomConfig())
  const sharedHandlers = {
    activeDocumentKey: args.activeDocumentKey,
    activeText: args.activeText,
    applyRemoteDocument: async ({ documentKey, text }: { documentKey: string; text: string }) => {
      await applyRemoteDocumentToMarkdownWorkspace({
        activeDocumentKey: args.activeDocumentKey,
        documentKey,
        text,
        setActiveMarkdownDocument: args.setActiveMarkdownDocument,
        setActiveText: args.setActiveText,
        userEditedActiveTextRef: args.userEditedActiveTextRef,
      })
    },
    revealRemoteLine: (line: number) => {
      args.revealLineInEditor(line)
    },
  }
  const storageRuntime = useAgenticGraphStorageCollaborationRuntime({
    ...sharedHandlers,
    active: args.active && hasAuthenticatedStorageRoom,
  })
  const p2pRuntime = useP2PCollaborationRuntime({
    ...sharedHandlers,
    active: args.active && !hasAuthenticatedStorageRoom,
  })
  return hasAuthenticatedStorageRoom
    ? storageRuntime
    : { ...p2pRuntime, rawJsonReadOnly: false }
}
