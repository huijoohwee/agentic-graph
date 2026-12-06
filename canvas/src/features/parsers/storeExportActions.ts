import { useGraphStore } from '@/hooks/useGraphStore'
import { verifyWorkflowPresetStorage } from '@/features/parsers/workflowPresets'
import {
  DatasetPath,
  saveGraphFile,
  exportGraphAsJSON,
  exportGraphAsCombinedCSV,
  exportGraphAsGraphML,
  exportGraphAsCypher,
  readExportPrefsMeta,
} from '@/lib/graph/file'
import {
  exportAsJsonLdBlob,
  exportAsRawJsonBlob,
  exportAsCombinedCsvBlob,
  exportAsGraphMlBlob,
  exportAsCypherBlob,
} from '@/lib/graph/io/adapter'
import {
  openSaveFilePickerHandle,
  writeBlobToFileHandle,
  saveBlobWithPicker,
  writeExportPrefs,
} from '@/lib/graph/save'
import { serializeMarkdownPipeTable } from '@/features/markdown/ui/markdownDataViewSerialize'
import { deriveFlowchartFrontmatterActiveViewGraph, deriveGraphDataForActiveView } from '@/hooks/active-graph-data/activeViewGraph'
import { resolveMermaidExportText } from '@/features/markdown-workspace/main/exports/exportMermaid'

const ensureExt = (name: string, allowed: string[], fallback: string): string => {
  const s = String(name || '').toLowerCase()
  const ok = allowed.some(ext => s.endsWith(ext))
  return ok ? name : fallback
}

const readGraphDataForExport = () => {
  const store = useGraphStore.getState()
  try {
    store.flushComposedPositionWritesNow()
  } catch {
    void 0
  }
  const baseGraph = store.graphData
  if (!baseGraph) return baseGraph
  try {
    if (store.canvasRenderMode === '2d' && store.canvas2dRenderer === 'flowchart') {
      return deriveFlowchartFrontmatterActiveViewGraph({
        graphData: baseGraph,
        markdownText: store.markdownDocumentText,
      }) || baseGraph
    }
    return deriveGraphDataForActiveView({
      graphData: baseGraph,
      frontmatterModeEnabled: store.frontmatterModeEnabled === true,
      multiDimTableModeEnabled: store.multiDimTableModeEnabled === true,
      documentSemanticMode: String(store.documentSemanticMode || 'document'),
      documentStructureBaselineLock: store.documentStructureBaselineLock === true,
      collapsedGroupIds: Array.isArray(store.collapsedGroupIds) ? store.collapsedGroupIds : [],
      markdownName: store.markdownDocumentName,
      markdownText: store.markdownDocumentText,
    })
  } catch {
    return baseGraph
  }
}

export const exportGraphJsonLdFromStore = () => {
  try {
    const current = readGraphDataForExport()
    if (!current) return
    const { lastApplied } = verifyWorkflowPresetStorage()
    const suggested = lastApplied ? (lastApplied.datasetFileName as DatasetPath) : undefined
    const base = suggested ? String(suggested) : 'graph.jsonld'
    const name = ensureExt(base, ['.jsonld', '.json'], 'graph.jsonld')

    const run = async () => {
      const handle = await openSaveFilePickerHandle(name, {
        description: 'JSON-LD Files',
        accept: { 'application/ld+json': ['.jsonld', '.json'] },
      })
      if (handle === '') return
      if (!handle) {
        await saveGraphFile(current, suggested)
        return
      }
      const blob = exportAsJsonLdBlob(current)
      await writeBlobToFileHandle(handle, blob)
    }

    void run()
  } catch {
    void 0
  }
}

export const exportGraphJsonFromStore = () => {
  try {
    const current = readGraphDataForExport()
    if (!current) return
    const { lastApplied } = verifyWorkflowPresetStorage()
    const suggested = lastApplied ? (lastApplied.datasetFileName as DatasetPath) : undefined
    const prefs = readExportPrefsMeta()
    const pref = prefs.format === 'json' && prefs.filename ? prefs.filename : 'graph.json'
    const base = suggested ? String(suggested) : pref
    const name = ensureExt(base, ['.json'], 'graph.json')

    const run = async () => {
      const handle = await openSaveFilePickerHandle(name, {
        description: 'JSON Files',
        accept: { 'application/json': ['.json'] },
      })
      if (handle === '') return
      if (!handle) {
        await exportGraphAsJSON(current, suggested)
        return
      }
      const blob = exportAsRawJsonBlob(current)
      await writeBlobToFileHandle(handle, blob)
      const nextName = typeof handle.name === 'string' && handle.name.trim() ? handle.name.trim() : name
      writeExportPrefs({ format: 'json', filename: nextName })
    }

    void run()
  } catch {
    void 0
  }
}

export const exportGraphCsvCombinedFromStore = () => {
  try {
    const current = readGraphDataForExport()
    if (!current) return
    const { lastApplied } = verifyWorkflowPresetStorage()
    const suggested = lastApplied ? (lastApplied.datasetFileName as DatasetPath) : undefined
    const prefs = readExportPrefsMeta()
    const pref = prefs.format === 'csv-combined' && prefs.filename ? prefs.filename : 'graph.csv'
    const base = suggested ? String(suggested) : pref
    const name = ensureExt(base, ['.csv'], 'graph.csv')

    const run = async () => {
      const handle = await openSaveFilePickerHandle(name, {
        description: 'CSV Files',
        accept: { 'text/csv': ['.csv'] },
      })
      if (handle === '') return
      if (!handle) {
        await exportGraphAsCombinedCSV(current, suggested)
        return
      }
      const blob = exportAsCombinedCsvBlob(current)
      await writeBlobToFileHandle(handle, blob)
      const nextName = typeof handle.name === 'string' && handle.name.trim() ? handle.name.trim() : name
      writeExportPrefs({ format: 'csv-combined', filename: nextName })
    }

    void run()
  } catch {
    void 0
  }
}

export const exportGraphMlFromStore = () => {
  try {
    const current = readGraphDataForExport()
    if (!current) return
    const { lastApplied } = verifyWorkflowPresetStorage()
    const suggested = lastApplied ? (lastApplied.datasetFileName as DatasetPath) : undefined
    const prefs = readExportPrefsMeta()
    const pref = prefs.format === 'graphml' && prefs.filename ? prefs.filename : 'graph.graphml'
    const base = suggested ? String(suggested) : pref
    const name = ensureExt(base, ['.graphml', '.xml'], 'graph.graphml')

    const run = async () => {
      const handle = await openSaveFilePickerHandle(name, {
        description: 'GraphML Files',
        accept: { 'application/graphml+xml': ['.graphml', '.xml'] },
      })
      if (handle === '') return
      if (!handle) {
        await exportGraphAsGraphML(current, suggested)
        return
      }
      const blob = exportAsGraphMlBlob(current)
      await writeBlobToFileHandle(handle, blob)
      const nextName = typeof handle.name === 'string' && handle.name.trim() ? handle.name.trim() : name
      writeExportPrefs({ format: 'graphml', filename: nextName })
    }

    void run()
  } catch {
    void 0
  }
}

export const exportCypherFromStore = () => {
  try {
    const current = readGraphDataForExport()
    if (!current) return
    const { lastApplied } = verifyWorkflowPresetStorage()
    const suggested = lastApplied ? (lastApplied.datasetFileName as DatasetPath) : undefined
    const prefs = readExportPrefsMeta()
    const pref = prefs.format === 'cypher' && prefs.filename ? prefs.filename : 'graph.cypher'
    const base = suggested ? String(suggested) : pref
    const name = ensureExt(base, ['.cypher', '.cql', '.txt'], 'graph.cypher')

    const run = async () => {
      const handle = await openSaveFilePickerHandle(name, {
        description: 'Cypher Files',
        accept: { 'text/plain': ['.cypher', '.cql', '.txt'] },
      })
      if (handle === '') return
      if (!handle) {
        await exportGraphAsCypher(current, suggested)
        return
      }
      const blob = exportAsCypherBlob(current)
      await writeBlobToFileHandle(handle, blob)
      const nextName = typeof handle.name === 'string' && handle.name.trim() ? handle.name.trim() : name
      writeExportPrefs({ format: 'cypher', filename: nextName })
    }

    void run()
  } catch {
    void 0
  }
}

export const exportGraphMarkdownFromStore = () => {
  try {
    const current = readGraphDataForExport()
    if (!current) return
    const { lastApplied } = verifyWorkflowPresetStorage()
    const suggested = lastApplied ? (lastApplied.datasetFileName as DatasetPath) : undefined
    const prefs = readExportPrefsMeta()
    const pref = prefs.format === 'markdown-graph' && prefs.filename ? prefs.filename : 'graph.md'
    const base = suggested ? String(suggested) : pref
    const name = ensureExt(base, ['.md', '.markdown'], 'graph.md')

    const run = async () => {
      const handle = await openSaveFilePickerHandle(name, {
        description: 'Markdown Files',
        accept: { 'text/markdown': ['.md', '.markdown'] },
      })
      if (handle === '') return

      const nodes = Array.isArray(current.nodes) ? current.nodes : []
      const edges = Array.isArray(current.edges) ? current.edges : []
      const MAX_ROWS = 800

      const nodeRows = nodes.slice(0, MAX_ROWS).map(n => [n.id, n.label, n.type])
      const edgeRows = edges
        .slice(0, MAX_ROWS)
        .map(e => [e.id, e.source, e.target, e.label, e.type])

      const jsonld = await exportAsJsonLdBlob(current).text().catch(() => '')

      const lines: string[] = []
      lines.push('---')
      lines.push('kgExportKind: "graph"')
      lines.push('kgExportFormat: "markdown+jsonld"')
      lines.push(`kgExportedAt: "${new Date().toISOString()}"`)
      lines.push('---')
      lines.push('')
      lines.push('# Graph')
      lines.push('')
      lines.push(`- Nodes: ${nodes.length}`)
      lines.push(`- Edges: ${edges.length}`)
      if (nodes.length > MAX_ROWS) lines.push(`- Nodes table clipped: ${nodes.length - MAX_ROWS} not shown`)
      if (edges.length > MAX_ROWS) lines.push(`- Edges table clipped: ${edges.length - MAX_ROWS} not shown`)
      lines.push('')
      lines.push('## Nodes')
      lines.push('')
      lines.push(...serializeMarkdownPipeTable({
        columns: ['id', 'label', 'type'],
        rows: nodeRows.length ? nodeRows : [['', '', '']],
      }))
      lines.push('')
      lines.push('## Edges')
      lines.push('')
      lines.push(...serializeMarkdownPipeTable({
        columns: ['id', 'source', 'target', 'label', 'type'],
        rows: edgeRows.length ? edgeRows : [['', '', '', '', '']],
      }))
      lines.push('')
      if (jsonld.trim()) {
        lines.push('## JSON-LD')
        lines.push('')
        lines.push('```jsonld')
        lines.push(jsonld.trim())
        lines.push('```')
        lines.push('')
      }
      const markdown = lines.join('\n')
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })

      if (!handle) {
        const saved = await saveBlobWithPicker(blob, name, { description: 'Markdown Files', accept: { 'text/markdown': ['.md', '.markdown'] } })
        if (saved && saved !== '') writeExportPrefs({ format: 'markdown-graph', filename: saved })
        return
      }

      await writeBlobToFileHandle(handle, blob)
      const nextName = typeof handle.name === 'string' && handle.name.trim() ? handle.name.trim() : name
      writeExportPrefs({ format: 'markdown-graph', filename: nextName })
    }

    void run()
  } catch {
    void 0
  }
}

export const exportGraphMermaidFromStore = () => {
  try {
    const store = useGraphStore.getState()
    const current = readGraphDataForExport()
    const mmdText = resolveMermaidExportText({
      graphData: store.graphData,
      activeRenderGraphData: current,
      markdownText: store.markdownDocumentText,
      documentName: store.markdownDocumentName,
    })
    if (!mmdText.trim()) return
    const { lastApplied } = verifyWorkflowPresetStorage()
    const suggested = lastApplied ? (lastApplied.datasetFileName as DatasetPath) : undefined
    const prefs = readExportPrefsMeta()
    const pref = prefs.format === 'mermaid' && prefs.filename ? prefs.filename : 'diagram.mmd'
    const base = suggested ? String(suggested) : pref
    const name = ensureExt(base, ['.mmd', '.mermaid'], 'diagram.mmd')

    const run = async () => {
      const handle = await openSaveFilePickerHandle(name, {
        description: 'Mermaid Diagram Files',
        accept: { 'text/plain': ['.mmd', '.mermaid'] },
      })
      if (handle === '') return
      const blob = new Blob([mmdText], { type: 'text/vnd.mermaid;charset=utf-8' })
      if (!handle) {
        const saved = await saveBlobWithPicker(blob, name, {
          description: 'Mermaid Diagram Files',
          accept: { 'text/plain': ['.mmd', '.mermaid'] },
        })
        if (saved && saved !== '') writeExportPrefs({ format: 'mermaid', filename: saved })
        return
      }
      await writeBlobToFileHandle(handle, blob)
      const nextName = typeof handle.name === 'string' && handle.name.trim() ? handle.name.trim() : name
      writeExportPrefs({ format: 'mermaid', filename: nextName })
    }

    void run()
  } catch {
    void 0
  }
}
