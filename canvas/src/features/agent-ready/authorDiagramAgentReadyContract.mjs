import yaml from 'js-yaml'

export const AUTHOR_DIAGRAM_AGENT_READY_TOOL_IDS = Object.freeze({
  authorDiagram: 'author_diagram',
})

export const AUTHOR_DIAGRAM_TOOL_NAME = 'agentic-graph.author_diagram'

const LOCAL_MUTATION_TOOL_ANNOTATIONS = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
  idempotentHint: false,
})

const NODE_ITEM_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 96 },
    label: { type: 'string', maxLength: 200 },
    type: { type: 'string', maxLength: 64 },
    shape: { type: 'string', maxLength: 48 },
    subgraphId: { type: 'string', maxLength: 96 },
    x: { type: 'number', minimum: -10000, maximum: 10000 },
    y: { type: 'number', minimum: -10000, maximum: 10000 },
  },
})

const EDGE_ITEM_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['source', 'target'],
  properties: {
    id: { type: 'string', maxLength: 128 },
    source: { type: 'string', minLength: 1, maxLength: 96 },
    target: { type: 'string', minLength: 1, maxLength: 96 },
    label: { type: 'string', maxLength: 160 },
    type: { type: 'string', maxLength: 64 },
  },
})

const SUBGRAPH_ITEM_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['id'],
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 96 },
    label: { type: 'string', maxLength: 160 },
    parentId: { type: 'string', maxLength: 96 },
    nodeIds: {
      type: 'array',
      maxItems: 128,
      items: { type: 'string', minLength: 1, maxLength: 96 },
    },
  },
})

export const AUTHOR_DIAGRAM_INPUT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {
    mode: { type: 'string', enum: ['replace', 'merge', 'patch'], default: 'replace' },
    format: { type: 'string', enum: ['flow', 'mermaid', 'structured'], default: 'structured' },
    title: { type: 'string', maxLength: 160 },
    workspacePath: { type: 'string', maxLength: 260 },
    markdown: { type: 'string', maxLength: 131072 },
    mermaid: { type: 'string', maxLength: 65536 },
    nodes: { type: 'array', maxItems: 128, items: NODE_ITEM_SCHEMA },
    edges: { type: 'array', maxItems: 256, items: EDGE_ITEM_SCHEMA },
    subgraphs: { type: 'array', maxItems: 32, items: SUBGRAPH_ITEM_SCHEMA },
    removeNodeIds: { type: 'array', maxItems: 128, items: { type: 'string', minLength: 1, maxLength: 96 } },
    removeEdgeIds: { type: 'array', maxItems: 256, items: { type: 'string', minLength: 1, maxLength: 128 } },
    applyToCanvas: { type: 'boolean', default: true },
  },
})

export const AUTHOR_DIAGRAM_OUTPUT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['ok', 'status', 'mode', 'format', 'markdown', 'summary'],
  properties: {
    ok: { type: 'boolean' },
    status: { type: 'string', enum: ['applied', 'compiled', 'failed'] },
    mode: { type: 'string', enum: ['replace', 'merge', 'patch'] },
    format: { type: 'string', enum: ['flow', 'mermaid', 'structured'] },
    workspacePath: { type: ['string', 'null'] },
    applied: { type: 'boolean' },
    markdown: { type: 'string' },
    mermaid: { type: ['string', 'null'] },
    summary: {
      type: 'object',
      additionalProperties: false,
      required: ['nodeCount', 'edgeCount', 'subgraphCount'],
      properties: {
        nodeCount: { type: 'number' },
        edgeCount: { type: 'number' },
        subgraphCount: { type: 'number' },
      },
    },
    error: { type: 'string' },
  },
})

export const buildAuthorDiagramAgentReadyToolContracts = (namespace = 'agentic-graph') => [
  {
    name: AUTHOR_DIAGRAM_AGENT_READY_TOOL_IDS.authorDiagram,
    webName: `${String(namespace || 'agentic-graph').trim()}.${AUTHOR_DIAGRAM_AGENT_READY_TOOL_IDS.authorDiagram}`,
    title: 'Author or Patch Canvas Diagram',
    description: 'Create, merge, or patch a diagram on the workspace canvas using structured nodes/edges/subgraphs, flow: YAML Markdown, or Mermaid syntax.',
    inputSchema: AUTHOR_DIAGRAM_INPUT_SCHEMA,
    outputSchema: AUTHOR_DIAGRAM_OUTPUT_SCHEMA,
    annotations: LOCAL_MUTATION_TOOL_ANNOTATIONS,
  },
]

const ALLOWED_INPUT_KEYS = new Set(Object.keys(AUTHOR_DIAGRAM_INPUT_SCHEMA.properties))
const ALLOWED_MODES = new Set(['replace', 'merge', 'patch'])
const ALLOWED_FORMATS = new Set(['flow', 'mermaid', 'structured'])

const cleanId = value => String(value ?? '').trim()
const cleanLabel = (value, fallback) => {
  const trimmed = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return trimmed || fallback
}

const stripMermaidFence = raw => {
  const trimmed = String(raw || '').replace(/\r\n/g, '\n').trim()
  const match = /^```(?:mermaid|mmd)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)
  return (match ? match[1] : trimmed).trim()
}

const parseFrontmatter = text => {
  const normalized = String(text || '').replace(/\r\n/g, '\n')
  const match = /^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/.exec(normalized)
  if (!match) return { frontmatter: null, body: normalized }
  try {
    const parsed = yaml.load(match[1])
    return {
      frontmatter: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null,
      body: String(match[2] || ''),
    }
  } catch {
    return { frontmatter: null, body: normalized }
  }
}

const parseFlowModelFromMarkdown = text => {
  const { frontmatter, body } = parseFrontmatter(text)
  const flow = frontmatter?.flow && typeof frontmatter.flow === 'object' ? frontmatter.flow : null
  if (flow) {
    const rawNodes = Array.isArray(flow.nodes) ? flow.nodes : []
    const rawEdges = Array.isArray(flow.edges)
      ? flow.edges
      : Array.isArray(flow.connections)
        ? flow.connections
        : []
    const rawSubgraphs = Array.isArray(flow.subgraphs) ? flow.subgraphs : []
    return {
      title: cleanLabel(frontmatter?.title, ''),
      body,
      nodes: rawNodes
        .map(node => ({
          id: cleanId(node?.id),
          label: cleanLabel(node?.label ?? node?.title, cleanId(node?.id)),
          type: cleanLabel(node?.type, 'Concept'),
          ...(node?.shape ? { shape: cleanLabel(node.shape, '') } : {}),
          ...(node?.subgraphId ? { subgraphId: cleanId(node.subgraphId) } : {}),
          ...(typeof node?.x === 'number' && Number.isFinite(node.x) ? { x: node.x } : {}),
          ...(typeof node?.y === 'number' && Number.isFinite(node.y) ? { y: node.y } : {}),
        }))
        .filter(node => Boolean(node.id)),
      edges: rawEdges
        .map((edge, index) => {
          const source = cleanId(edge?.source ?? edge?.from)
          const target = cleanId(edge?.target ?? edge?.to)
          return {
            id: cleanId(edge?.id) || `edge-${source}-${target}-${index + 1}`,
            source,
            target,
            ...(edge?.label ? { label: cleanLabel(edge.label, '') } : {}),
            type: cleanLabel(edge?.type, 'flow'),
          }
        })
        .filter(edge => Boolean(edge.source && edge.target)),
      subgraphs: rawSubgraphs
        .map(group => ({
          id: cleanId(group?.id),
          label: cleanLabel(group?.label ?? group?.title, cleanId(group?.id)),
          ...(group?.parentId ? { parentId: cleanId(group.parentId) } : {}),
          nodeIds: Array.isArray(group?.nodeIds) ? group.nodeIds.map(cleanId).filter(Boolean) : [],
        }))
        .filter(group => Boolean(group.id)),
    }
  }
  const fenceMatch = /```(?:mermaid|mmd)\s*\n([\s\S]*?)\n```/i.exec(String(text || ''))
  const mermaidText = fenceMatch ? fenceMatch[1] : ''
  if (!mermaidText) return { title: '', body: '', nodes: [], edges: [], subgraphs: [] }
  const nodeMap = new Map()
  const edges = []
  for (const rawLine of mermaidText.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('%%') || /^(?:flowchart|graph|subgraph|end|direction)\b/i.test(line)) continue
    const edgeMatch = /^([A-Za-z0-9_.-]+)(?:\[([^\]]*)\]|\(([^)]*)\))?\s*[-=.]+(?:\|([^|]*)\|)?[-=.]*>\s*([A-Za-z0-9_.-]+)(?:\[([^\]]*)\]|\(([^)]*)\))?/.exec(line)
    if (edgeMatch) {
      const source = edgeMatch[1]
      const target = edgeMatch[5]
      const srcLabel = edgeMatch[2] || edgeMatch[3] || source
      const tgtLabel = edgeMatch[6] || edgeMatch[7] || target
      if (!nodeMap.has(source)) nodeMap.set(source, { id: source, label: cleanLabel(srcLabel, source), type: 'Concept' })
      if (!nodeMap.has(target)) nodeMap.set(target, { id: target, label: cleanLabel(tgtLabel, target), type: 'Concept' })
      edges.push({
        id: `edge-${source}-${target}-${edges.length + 1}`,
        source,
        target,
        ...(edgeMatch[4] ? { label: cleanLabel(edgeMatch[4], '') } : {}),
        type: 'flow',
      })
    }
  }
  return { title: '', body: '', nodes: [...nodeMap.values()], edges, subgraphs: [] }
}

const assignGridCoordinates = nodes =>
  nodes.map((node, index) => {
    const col = index % 5
    const row = Math.floor(index / 5)
    return {
      ...node,
      x: typeof node.x === 'number' && Number.isFinite(node.x) ? node.x : 120 + col * 220,
      y: typeof node.y === 'number' && Number.isFinite(node.y) ? node.y : 120 + row * 140,
    }
  })

const serializeModelToMermaid = ({ nodes, edges, subgraphs }) => {
  const lines = ['flowchart TD']
  const groupedIds = new Set()
  const escapeMermaidLabel = label => String(label || '').replace(/"/g, "'").replace(/\r?\n/g, ' ').trim()
  for (const group of subgraphs) {
    lines.push(`  subgraph ${group.id}["${escapeMermaidLabel(group.label || group.id)}"]`)
    for (const nodeId of group.nodeIds || []) {
      const node = nodes.find(entry => entry.id === nodeId)
      if (!node) continue
      groupedIds.add(node.id)
      lines.push(`    ${node.id}["${escapeMermaidLabel(node.label || node.id)}"]`)
    }
    lines.push('  end')
  }
  for (const node of nodes) {
    if (groupedIds.has(node.id)) continue
    lines.push(`  ${node.id}["${escapeMermaidLabel(node.label || node.id)}"]`)
  }
  for (const edge of edges) {
    const labelPart = edge.label ? `|"${escapeMermaidLabel(edge.label)}"|` : ''
    lines.push(`  ${edge.source} -->${labelPart} ${edge.target}`)
  }
  return lines.join('\n')
}

const serializeModelToFlowMarkdown = ({ title, nodes, edges, subgraphs, body }) => {
  const resolvedTitle = cleanLabel(title, 'Generated Diagram')
  const positionedNodes = assignGridCoordinates(nodes)
  const frontmatterDoc = {
    title: resolvedTitle,
    flow: {
      nodes: positionedNodes.map(node => ({
        id: node.id,
        label: cleanLabel(node.label, node.id),
        type: cleanLabel(node.type, 'Concept'),
        ...(node.shape ? { shape: node.shape } : {}),
        ...(node.subgraphId ? { subgraphId: node.subgraphId } : {}),
        x: node.x,
        y: node.y,
      })),
      edges: edges.map((edge, index) => ({
        id: cleanId(edge.id) || `edge-${edge.source}-${edge.target}-${index + 1}`,
        source: edge.source,
        target: edge.target,
        ...(edge.label ? { label: edge.label } : {}),
        type: cleanLabel(edge.type, 'flow'),
      })),
      ...(subgraphs.length > 0
        ? {
            subgraphs: subgraphs.map(group => ({
              id: group.id,
              label: cleanLabel(group.label, group.id),
              ...(group.parentId ? { parentId: group.parentId } : {}),
              nodeIds: [...new Set(group.nodeIds || [])],
            })),
          }
        : {}),
    },
  }
  const yamlText = yaml.dump(frontmatterDoc, { lineWidth: 120, noRefs: true }).trimEnd()
  const resolvedBody = cleanLabel(body, '') ? String(body).trim() : `# ${resolvedTitle}`
  return `---\n${yamlText}\n---\n\n${resolvedBody}\n`
}

export function compileAuthorDiagramOperation(rawInput = {}, options = {}) {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new Error('author_diagram input must be a JSON object.')
  }
  for (const key of Object.keys(rawInput)) {
    if (!ALLOWED_INPUT_KEYS.has(key)) {
      throw new Error(`Unsupported author_diagram property: ${key}`)
    }
  }
  const mode = cleanId(rawInput.mode || 'replace')
  if (!ALLOWED_MODES.has(mode)) throw new Error(`Unsupported author_diagram mode: ${mode}`)

  const inferredFormat = rawInput.format
    ? cleanId(rawInput.format)
    : typeof rawInput.mermaid === 'string' && rawInput.mermaid.trim()
      ? 'mermaid'
      : typeof rawInput.markdown === 'string' && rawInput.markdown.trim()
        ? 'flow'
        : 'structured'
  if (!ALLOWED_FORMATS.has(inferredFormat)) {
    throw new Error(`Unsupported author_diagram format: ${inferredFormat}`)
  }

  const existingMarkdown = typeof options.existingMarkdown === 'string' ? options.existingMarkdown : ''
  const baseModel = mode === 'replace'
    ? { title: '', body: '', nodes: [], edges: [], subgraphs: [] }
    : parseFlowModelFromMarkdown(existingMarkdown)

  if (inferredFormat === 'mermaid' && typeof rawInput.mermaid === 'string' && rawInput.mermaid.trim() && mode === 'replace') {
    const mermaidBody = stripMermaidFence(rawInput.mermaid)
    if (!mermaidBody || /<\s*script\b/i.test(mermaidBody)) {
      throw new Error('Mermaid source is empty or contains disallowed script tags.')
    }
    const title = cleanLabel(rawInput.title, 'Mermaid Diagram')
    const markdown = `# ${title}\n\n\`\`\`mermaid\n${mermaidBody}\n\`\`\`\n`
    const parsedSummary = parseFlowModelFromMarkdown(markdown)
    const statementCount = mermaidBody.split('\n').filter(line => line.trim() && !line.trim().startsWith('%%')).length
    return {
      ok: true,
      status: 'compiled',
      mode,
      format: 'mermaid',
      workspacePath: rawInput.workspacePath ? cleanId(rawInput.workspacePath) : null,
      applied: false,
      markdown,
      mermaid: mermaidBody,
      summary: {
        nodeCount: parsedSummary.nodes.length || Math.max(1, statementCount - 1),
        edgeCount: parsedSummary.edges.length,
        subgraphCount: parsedSummary.subgraphs.length,
      },
    }
  }

  let incomingModel = { title: '', body: '', nodes: [], edges: [], subgraphs: [] }
  if (typeof rawInput.markdown === 'string' && rawInput.markdown.trim()) {
    const rawMd = rawInput.markdown.replace(/\r\n/g, '\n').trim()
    const normalizedMd = rawMd.startsWith('---') ? rawMd : `---\n${rawMd}\n---\n`
    incomingModel = parseFlowModelFromMarkdown(normalizedMd)
    if (mode === 'replace' && incomingModel.nodes.length === 0 && !Array.isArray(rawInput.nodes)) {
      throw new Error('flow markdown must declare at least one node under flow.nodes.')
    }
  }

  const nodeMap = new Map(baseModel.nodes.map(node => [node.id, { ...node }]))
  const edgeMap = new Map(baseModel.edges.map(edge => [edge.id, { ...edge }]))
  const subgraphMap = new Map(baseModel.subgraphs.map(group => [group.id, { ...group, nodeIds: [...(group.nodeIds || [])] }]))

  const removeNodes = new Set((Array.isArray(rawInput.removeNodeIds) ? rawInput.removeNodeIds : []).map(cleanId).filter(Boolean))
  for (const nodeId of removeNodes) {
    nodeMap.delete(nodeId)
    for (const [edgeId, edge] of edgeMap.entries()) {
      if (edge.source === nodeId || edge.target === nodeId) edgeMap.delete(edgeId)
    }
    for (const group of subgraphMap.values()) {
      group.nodeIds = group.nodeIds.filter(id => id !== nodeId)
    }
  }

  const removeEdges = new Set((Array.isArray(rawInput.removeEdgeIds) ? rawInput.removeEdgeIds : []).map(cleanId).filter(Boolean))
  for (const [edgeId, edge] of edgeMap.entries()) {
    if (removeEdges.has(edgeId) || removeEdges.has(`${edge.source}->${edge.target}`)) {
      edgeMap.delete(edgeId)
    }
  }

  const upsertNodes = [...incomingModel.nodes, ...(Array.isArray(rawInput.nodes) ? rawInput.nodes : [])]
  for (const rawNode of upsertNodes) {
    const id = cleanId(rawNode?.id)
    if (!id) throw new Error('Every diagram node must include a non-empty id.')
    const prev = nodeMap.get(id) || { id, label: id, type: 'Concept' }
    nodeMap.set(id, {
      ...prev,
      id,
      label: rawNode?.label !== undefined ? cleanLabel(rawNode.label, id) : prev.label,
      type: rawNode?.type !== undefined ? cleanLabel(rawNode.type, 'Concept') : prev.type,
      ...(rawNode?.shape !== undefined ? { shape: cleanLabel(rawNode.shape, '') } : prev.shape ? { shape: prev.shape } : {}),
      ...(rawNode?.subgraphId !== undefined ? { subgraphId: cleanId(rawNode.subgraphId) } : prev.subgraphId ? { subgraphId: prev.subgraphId } : {}),
      ...(typeof rawNode?.x === 'number' && Number.isFinite(rawNode.x) ? { x: rawNode.x } : typeof prev.x === 'number' ? { x: prev.x } : {}),
      ...(typeof rawNode?.y === 'number' && Number.isFinite(rawNode.y) ? { y: rawNode.y } : typeof prev.y === 'number' ? { y: prev.y } : {}),
    })
  }

  const upsertSubgraphs = [...incomingModel.subgraphs, ...(Array.isArray(rawInput.subgraphs) ? rawInput.subgraphs : [])]
  for (const rawGroup of upsertSubgraphs) {
    const id = cleanId(rawGroup?.id)
    if (!id) throw new Error('Every subgraph must include a non-empty id.')
    const prev = subgraphMap.get(id) || { id, label: id, nodeIds: [] }
    const nextNodeIds = Array.isArray(rawGroup?.nodeIds)
      ? rawGroup.nodeIds.map(cleanId).filter(Boolean)
      : prev.nodeIds
    subgraphMap.set(id, {
      ...prev,
      id,
      label: rawGroup?.label !== undefined ? cleanLabel(rawGroup.label, id) : prev.label,
      ...(rawGroup?.parentId ? { parentId: cleanId(rawGroup.parentId) } : prev.parentId ? { parentId: prev.parentId } : {}),
      nodeIds: [...new Set(nextNodeIds)],
    })
  }

  for (const node of nodeMap.values()) {
    if (node.subgraphId && subgraphMap.has(node.subgraphId)) {
      const group = subgraphMap.get(node.subgraphId)
      if (!group.nodeIds.includes(node.id)) group.nodeIds.push(node.id)
    }
  }

  const upsertEdges = [...incomingModel.edges, ...(Array.isArray(rawInput.edges) ? rawInput.edges : [])]
  for (const rawEdge of upsertEdges) {
    const source = cleanId(rawEdge?.source)
    const target = cleanId(rawEdge?.target)
    if (!source || !target) throw new Error('Every diagram edge must include non-empty source and target node ids.')
    if (!nodeMap.has(source)) nodeMap.set(source, { id: source, label: source, type: 'Concept' })
    if (!nodeMap.has(target)) nodeMap.set(target, { id: target, label: target, type: 'Concept' })
    const edgeId = cleanId(rawEdge?.id) || `edge-${source}-${target}`
    const prev = edgeMap.get(edgeId)
    edgeMap.set(edgeId, {
      ...prev,
      id: edgeId,
      source,
      target,
      ...(rawEdge?.label !== undefined ? { label: cleanLabel(rawEdge.label, '') } : prev?.label ? { label: prev.label } : {}),
      type: rawEdge?.type !== undefined ? cleanLabel(rawEdge.type, 'flow') : prev?.type || 'flow',
    })
  }

  const finalNodes = [...nodeMap.values()]
  const finalEdges = [...edgeMap.values()]
  const finalSubgraphs = [...subgraphMap.values()].map(group => ({
    ...group,
    nodeIds: group.nodeIds.filter(id => nodeMap.has(id)),
  }))

  if (finalNodes.length === 0 && removeNodes.size === 0 && removeEdges.size === 0) {
    throw new Error('author_diagram requires nodes, edges, markdown, mermaid, or patch removals.')
  }

  const title = cleanLabel(rawInput.title || incomingModel.title || baseModel.title, 'Generated Diagram')
  const mermaid = serializeModelToMermaid({ nodes: finalNodes, edges: finalEdges, subgraphs: finalSubgraphs })
  const markdown = inferredFormat === 'mermaid'
    ? `# ${title}\n\n\`\`\`mermaid\n${mermaid}\n\`\`\`\n`
    : serializeModelToFlowMarkdown({
        title,
        nodes: finalNodes,
        edges: finalEdges,
        subgraphs: finalSubgraphs,
        body: incomingModel.body || baseModel.body,
      })

  return {
    ok: true,
    status: 'compiled',
    mode,
    format: inferredFormat,
    workspacePath: rawInput.workspacePath ? cleanId(rawInput.workspacePath) : null,
    applied: false,
    markdown,
    mermaid,
    summary: {
      nodeCount: finalNodes.length,
      edgeCount: finalEdges.length,
      subgraphCount: finalSubgraphs.length,
    },
  }
}
