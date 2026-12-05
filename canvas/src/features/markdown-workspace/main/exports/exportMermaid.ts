import { saveBlobWithPicker, downloadBlob } from '@/lib/graph/save'
import { writeAgenticOsCompanionOutputText, writeWorkspaceBlobArtifactAtPath } from '@/features/chat/chatHistoryWorkspace.output'
import { readWorkspaceInitializationOutputDocsAbsRoot } from '@/features/workspace-fs/workspaceSeedProviderPaths'
import {
  resolveMermaidExportText as resolveCoreMermaidExportText,
  serializeGraphToMermaid,
  type MermaidFlowDirection,
} from '@/lib/mermaid/serializeGraphToMermaid'
import type { GraphData } from '@/lib/graph/types'
import type { UiToastInput } from '@/hooks/store/types'

const RAW_MERMAID_HEADER_RE = /^(?:%%\{[\s\S]*?\}%%\s*)*(?:flowchart|graph|sequenceDiagram|erDiagram|classDiagram|stateDiagram(?:-v2)?|gitGraph|gantt|mindmap|timeline|pie|journey|quadrantChart|xychart-beta|C4Context|requirementDiagram|sankey(?:-beta)?|kanban|packet(?:-beta)?|block-beta|architecture-beta|eventmodeling)\b/i

export const resolveMermaidExportText = (args: {
  graphData?: unknown
  activeRenderGraphData?: unknown
  markdownText?: string | null
  documentName?: string | null
  direction?: MermaidFlowDirection
}): string => {
  const rawText = String(args.markdownText || '').trim()
  const docName = String(args.documentName || '').trim().toLowerCase()
  if (rawText && (docName.endsWith('.mmd') || docName.endsWith('.mermaid') || RAW_MERMAID_HEADER_RE.test(rawText))) {
    const strippedFence = /^```(?:mermaid|mmd)?\s*\n([\s\S]*?)\n```$/i.exec(rawText)
    return `${(strippedFence ? strippedFence[1] : rawText).trim()}\n`
  }
  const effectiveGraph = (args.activeRenderGraphData ?? args.graphData ?? null) as GraphData | null
  const coreResolved = resolveCoreMermaidExportText({
    graphData: effectiveGraph,
    markdownText: args.markdownText ?? null,
    direction: args.direction,
  }).trim()
  if (coreResolved) return `${coreResolved}\n`
  const serialized = serializeGraphToMermaid(effectiveGraph, {
    direction: args.direction,
    preferExistingMermaidSource: true,
    activeMarkdownText: args.markdownText ?? null,
    includeStyles: true,
  }).trim()
  return serialized ? `${serialized}\n` : ''
}

export async function exportCanvasMermaid(args: {
  exportBaseName: string
  activeDocumentPath?: string | null
  graphData?: unknown
  activeRenderGraphData?: unknown
  markdownText?: string | null
  direction?: MermaidFlowDirection
  pushUiToast?: (toast: UiToastInput) => void
}): Promise<string | null> {
  try {
    const text = resolveMermaidExportText({
      graphData: args.graphData,
      activeRenderGraphData: args.activeRenderGraphData,
      markdownText: args.markdownText,
      documentName: args.activeDocumentPath,
      direction: args.direction,
    })
    if (!text.trim()) {
      args.pushUiToast?.({ id: 'export-mermaid-empty', kind: 'warning', message: 'No diagram content available for Mermaid export.' })
      return null
    }
    const blob = new Blob([text], { type: 'text/vnd.mermaid;charset=utf-8' })
    const base = String(args.exportBaseName || '').trim().replace(/[\\/\u0000-\u001f]/g, '_')
    const name = `${base && !/^\.+$/.test(base) ? base : 'diagram'}.mmd`
    const outputRoot = readWorkspaceInitializationOutputDocsAbsRoot()
    if (outputRoot) {
      const savedPath = await writeWorkspaceBlobArtifactAtPath({ absolutePath: `${outputRoot}/${name}`, blob })
      if (savedPath) {
        await writeAgenticOsCompanionOutputText({ workspacePath: args.activeDocumentPath, extension: 'mmd', text })
        return text
      }
    }
    const saved = await saveBlobWithPicker(blob, name, {
      description: 'Mermaid Diagram Files',
      accept: { 'text/plain': ['.mmd', '.mermaid'] },
    })
    if (saved === '') return null
    if (!saved) downloadBlob(blob, name)
    await writeAgenticOsCompanionOutputText({
      workspacePath: args.activeDocumentPath,
      extension: 'mmd',
      text,
    })
    return text
  } catch {
    return null
  }
}
