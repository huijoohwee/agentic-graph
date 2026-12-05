import { runCanvasAuthoringTurn } from '@/features/graph-editor/canvasAuthoringTurn'
import { shouldApplyImportedCanvasDocumentToGraph } from '@/features/markdown-workspace/workspaceImport'
import { applyWorkspaceImportToCanvas } from '@/features/workspace-fs/applyWorkspaceImportToCanvas'
import { getWorkspaceFs } from '@/features/workspace-fs/workspaceFs'
import { normalizeWorkspacePath, workspaceBasename, workspaceDocumentKey } from '@/features/workspace-fs/path'
import { useMarkdownExplorerStore } from '@/features/markdown-explorer/store'
import { requestMarkdownExplorerSourceFilesOpen } from '@/features/markdown/ui/useMarkdownExplorerSectionCollapseState'
import {
  readSourceFilesBootstrapSnapshot,
  subscribeSourceFilesBootstrapReady,
} from '@/features/source-files/sourceFilesBootstrapReadiness'
import { resolveActivePathMaterializationSourceAuthority } from '@/features/source-files/sourceFilesActivePathAuthority'
import { useGraphStore } from '@/hooks/useGraphStore'
import { normalizeMermaidMmdToMarkdown } from 'grph-shared/markdown/mermaidInput'

const ACTIVE_PATH_AUTHORITY_TIMEOUT_MS = 3_000

async function activateChatAgenticOsWorkspacePath(path: string): Promise<boolean> {
  const workspacePath = normalizeWorkspacePath(path)
  if (!workspacePath || workspacePath === '/') return false
  requestMarkdownExplorerSourceFilesOpen(workspacePath)
  if (readSourceFilesBootstrapSnapshot().basePhase !== 'ready') {
    useMarkdownExplorerStore.getState().setActivePath(workspacePath)
    await Promise.resolve()
    return useMarkdownExplorerStore.getState().activePath === workspacePath
  }

  const sourceAuthorityIntentKey =
    resolveActivePathMaterializationSourceAuthority(workspacePath).sourceAuthorityIntentKey
  return await new Promise<boolean>(resolve => {
    let settled = false
    let requestStarted = false
    let activationYielded = false
    let unsubscribeSourceAuthority = () => void 0
    let unsubscribeExplorer = () => void 0
    const finish = (accepted: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      unsubscribeSourceAuthority()
      unsubscribeExplorer()
      resolve(accepted)
    }
    const inspect = () => {
      if (!requestStarted) return
      if (useMarkdownExplorerStore.getState().activePath !== workspacePath) {
        finish(false)
        return
      }
      const snapshot = readSourceFilesBootstrapSnapshot()
      if (snapshot.documentIntentKey === sourceAuthorityIntentKey) {
        if (snapshot.documentIntentPhase === 'error') {
          finish(false)
          return
        }
        if (snapshot.documentIntentPhase === 'resolving') return
        if (snapshot.documentIntentPhase === 'ready' && activationYielded) {
          finish(true)
          return
        }
      }
      // The mounted Source Files owner begins its intent synchronously. No matching
      // intent after one microtask means this caller is running without that owner.
      if (activationYielded) finish(true)
    }
    const timeout = setTimeout(() => finish(false), ACTIVE_PATH_AUTHORITY_TIMEOUT_MS)
    unsubscribeSourceAuthority = subscribeSourceFilesBootstrapReady(inspect)
    unsubscribeExplorer = useMarkdownExplorerStore.subscribe(inspect)
    requestStarted = true
    useMarkdownExplorerStore.getState().setActivePath(workspacePath)
    queueMicrotask(() => {
      activationYielded = true
      inspect()
    })
  })
}

export async function applyChatAgenticOsDocumentTextToCanvas({
  name,
  text,
}: {
  name: string
  text: string
}): Promise<boolean> {
  return await useGraphStore.getState().setActiveMarkdownDocument({
    name,
    text: normalizeMermaidMmdToMarkdown(name, text),
    normalizeMermaidMmd: false,
    sourceUrl: null,
    jsonSourceText: null,
    applyViewPreset: true,
    applyToGraph: true,
    forceApplyToGraph: true,
  })
}

export async function canApplyChatAgenticOsWorkspaceDocumentToCanvas(path: string): Promise<boolean> {
  const workspacePath = normalizeWorkspacePath(path)
  if (!workspacePath) return false
  const fs = await getWorkspaceFs()
  await fs.ensureSeed()
  const text = String((await fs.readFileText(workspacePath)) || '')
  return shouldApplyImportedCanvasDocumentToGraph({ path: workspacePath, text })
}

export async function applyChatAgenticOsWorkspaceDocumentToCanvas(path: string): Promise<boolean> {
  const workspacePath = normalizeWorkspacePath(path)
  if (!workspacePath) return false
  const fs = await getWorkspaceFs()
  await fs.ensureSeed()
  const text = String((await fs.readFileText(workspacePath)) || '')
  if (!shouldApplyImportedCanvasDocumentToGraph({ path: workspacePath, text })) return false
  await applyWorkspaceImportToCanvas({
    fs,
    createdPaths: [workspacePath],
    opts: {
      applyToGraph: true,
      skipComposedGraphApply: true,
    },
  })
  if (!await activateChatAgenticOsWorkspacePath(workspacePath)) return false
  const name = workspaceDocumentKey(workspacePath) || workspaceBasename(workspacePath) || workspacePath
  return await applyChatAgenticOsDocumentTextToCanvas({ name, text })
}

export async function applyCanvasAuthoringReply(
  initial: ReturnType<typeof useGraphStore.getState>, controller: AbortController, reply: string, drawing = false,
  generatePaths?: (prompt: string) => Promise<string[][]>,
  generateSpec?: (prompt: string, state: ReturnType<typeof useGraphStore.getState>) => Promise<import('@/features/graph-editor/canvasDiagramPatch').CanvasDiagramAuthoringSpec>,
) {
  return runCanvasAuthoringTurn(initial, controller, 'Apply canvas diagram', async state => {
    if (drawing) {
      const { isExplicitLocalCanvasSyntax } = await import('./promptPresetInvocation')
      if (generateSpec && !isExplicitLocalCanvasSyntax(reply)) {
        const { stageDiagramAuthoringSpec } = await import('@/features/graph-editor/canvasDiagramPatch')
        const spec = await generateSpec(reply, state)
        controller.signal.throwIfAborted()
        return stageDiagramAuthoringSpec(state, spec)
      }
      const { stageSketchPrompt, CanvasDescriptionNeedsModel } = await import('@/features/graph-editor/canvasSketchPrompt')
      controller.signal.throwIfAborted()
      try {
        return stageSketchPrompt(state, reply, undefined, !!(generatePaths || generateSpec))
      } catch (error) {
        if (!(error instanceof CanvasDescriptionNeedsModel) || (!generatePaths && !generateSpec)) throw error
        if (generateSpec) {
          const { stageDiagramAuthoringSpec } = await import('@/features/graph-editor/canvasDiagramPatch')
          const spec = await generateSpec(reply, state)
          controller.signal.throwIfAborted()
          return stageDiagramAuthoringSpec(state, spec)
        }
        const paths = await generatePaths!(reply)
        controller.signal.throwIfAborted()
        return stageSketchPrompt(state, reply, paths)
      }
    }
    const { stageCanvasReply } = await import('@/features/graph-editor/canvasAuthoringFlow')
    return stageCanvasReply(state, reply)
  })
}
