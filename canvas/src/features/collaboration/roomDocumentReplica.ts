import {
  applySourceTextToCollaborationYDoc,
  applyYjsUpdateBase64,
  createCollaborationYDoc,
  encodeCollaborationYDocStateBase64,
  encodeYjsUpdateBase64,
  serializeCollaborationYDoc,
  type CollaborationDocumentKind,
} from 'grph-shared/collaboration/yjsSnapshot'
import * as Y from 'yjs'

/**
 * `merged` holds everything known about the document. `view` holds only what the editor has shown,
 * so an edit typed before a remote change reaches the editor merges with it and does not undo it.
 */
export const createRoomDocumentReplica = (args: {
  documentKey: string
  documentKind: CollaborationDocumentKind
  stateBase64: string
  queuedUpdates: readonly string[]
  editorText: string
}) => {
  const { documentKey, documentKind } = args
  const createDoc = () => createCollaborationYDoc({
    documentKey,
    documentKind,
    initialText: documentKind === 'json' ? '{}' : '',
  })
  const read = (doc: Y.Doc) => serializeCollaborationYDoc({ doc, documentKind })
  const merged = createDoc()
  const view = createDoc()
  for (const updateBase64 of [args.stateBase64, ...args.queuedUpdates]) {
    applyYjsUpdateBase64({ doc: merged, updateBase64 })
  }
  applyYjsUpdateBase64({ doc: view, updateBase64: encodeCollaborationYDocStateBase64(merged) })
  // Texts handed to the editor that it has not shown yet, oldest first.
  let offered: Array<{ text: string; stateBase64: string }> = []
  let adopted = args.editorText === read(merged)
  if (!adopted) offered = [{ text: read(merged), stateBase64: encodeCollaborationYDocStateBase64(merged) }]

  /** True when this text was handed to the editor by the replica and is now shown. */
  const noteShown = (editorText: string): boolean => {
    const index = offered.findIndex(entry => entry.text === editorText)
    if (index < 0) return false
    applyYjsUpdateBase64({ doc: view, updateBase64: offered[index]!.stateBase64 })
    offered = offered.slice(index + 1)
    adopted = true
    return true
  }

  return {
    noteShown,
    documentKind,
    text: () => read(merged),
    applyRemote: (updateBase64: string): void => {
      applyYjsUpdateBase64({ doc: merged, updateBase64 })
    },
    /** Returns the update to publish when the editor text is a local edit. */
    readLocalEdit: (editorText: string): string | null => {
      if (noteShown(editorText) || !adopted) return null
      const before = Y.encodeStateVector(view)
      try {
        if (!applySourceTextToCollaborationYDoc({ doc: view, documentKind, text: editorText })) return null
      } catch {
        return null // Half-typed JSON is published once it parses.
      }
      const updateBase64 = encodeYjsUpdateBase64(Y.encodeStateAsUpdate(view, before))
      applyYjsUpdateBase64({ doc: merged, updateBase64 })
      return updateBase64
    },
    /** Returns merged text the editor has not been given yet. */
    readEditorRefresh: (): string | null => {
      const text = read(merged)
      const latest = offered.length ? offered[offered.length - 1]!.text : read(view)
      if (text === latest) return null
      offered.push({ text, stateBase64: encodeCollaborationYDocStateBase64(merged) })
      return text
    },
  }
}
