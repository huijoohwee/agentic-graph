import { useGraphStore } from '@/hooks/useGraphStore'
import { useMarkdownExplorerStore } from '@/features/markdown-explorer/store'
import { inspectLocal2dZoomViewport } from './local2dZoomViewportInspection'
import { inspectLocalSourceFilesSnapshot } from './localSourceFilesSnapshotInspection'
import type { AgentReadyToolContract, WebMcpTool } from './webMcpRuntimeTypes'

export const buildInspectLocal2dZoomViewportTool = (
  contract: AgentReadyToolContract,
): WebMcpTool => ({
  name: contract.webName,
  title: contract.title,
  description: contract.description,
  inputSchema: contract.inputSchema,
  annotations: contract.annotations,
  execute: async () => {
    const state = useGraphStore.getState()
    return inspectLocal2dZoomViewport({
      markdownDocumentName: state.markdownDocumentName,
      canvasRenderMode: state.canvasRenderMode,
      canvas2dRenderer: state.canvas2dRenderer,
      schema: state.schema,
      graphData: state.graphData,
      documentSemanticMode: state.documentSemanticMode,
      frontmatterModeEnabled: state.frontmatterModeEnabled,
      multiDimTableModeEnabled: state.multiDimTableModeEnabled,
      documentStructureBaselineLock: state.documentStructureBaselineLock,
      renderMediaAsNodes: state.renderMediaAsNodes,
      mediaPanelDensity: state.mediaPanelDensity,
      collapsedGroupIds: state.collapsedGroupIds,
      designRendererWebpageLayoutKey: state.designRendererWebpageLayoutKey,
      viewPinned: state.viewPinned,
      fitToScreenMode: state.fitToScreenMode,
      zoomToSelectionMode: state.zoomToSelectionMode,
      zoomState: state.zoomState,
      zoomStateByKey: state.zoomStateByKey,
    })
  },
})

export const buildInspectLocalSourceFilesSnapshotTool = (
  contract: AgentReadyToolContract,
): WebMcpTool => ({
  name: contract.webName,
  title: contract.title,
  description: contract.description,
  inputSchema: contract.inputSchema,
  annotations: contract.annotations,
  execute: async () => {
    const state = useGraphStore.getState()
    return inspectLocalSourceFilesSnapshot({
      sourceFiles: state.sourceFiles,
      activePath: useMarkdownExplorerStore.getState().activePath,
    })
  },
})
