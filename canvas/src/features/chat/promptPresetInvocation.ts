export type PromptPresetInvocationResult =
  | { ok: true; prompt: string }
  | { ok: false; error: string }

export async function loadPromptPresetInvocation(id: string): Promise<PromptPresetInvocationResult> {
  const { selectGatewayPreset } = await import('./gatewayPresetCatalog')
  return selectGatewayPreset(id)
}

/** A deliberately submitted source projection can run entirely on the device. */
export function isCanvasSourceProjection(input: string): boolean {
  return /^\/canvas\.project\s+@source\.frontmatter\s+@source\.body\s+@canvas(?:\s|$)/.test(input.trimStart().split('\n', 1)[0] ?? '')
}

const drawingIntent = /^(?:please\s+)?(?:sketch|draw|diagram)\b(?!\s+(?:on|from|up|attention|a conclusion|conclusions|a comparison|parallels)\b)/i
const naturalLanguageDiagramCreateIntent = /^(?:please\s+)?(?:create|generate|build|make|design|draft|render|visualize|map\s+out|author)\b(?![^\n]*\b(?:card|cards|widget|widgets|probe[-\s]?tree|storyboard\s+card)\b)[^\n]{0,80}?\b(?:flowchart|diagram|workflow|sequence\s+diagram|er\s+diagram|entity[-\s]+relationship\s+diagram|class\s+diagram|state\s+diagram|architecture(?:\s+diagram|\s+graph|\s+map)?|system\s+diagram|topology(?:\s+diagram|\s+graph)?|dataflow(?:\s+diagram)?|pipeline\s+diagram|mind\s*map|gantt(?:\s+chart|\s+diagram)?|git\s*graph)\b/i
const naturalLanguageDiagramRefinementIntent = /^(?:please\s+)?(?:(?:update|modify|refine|edit|extend|expand|revise|patch)\s+(?:the\s+|this\s+|current\s+)?(?:diagram|flowchart|workflow|graph|architecture|sequence\s+diagram|er\s+diagram|state\s+diagram|mind\s*map|gantt|git\s*graph)\b|(?:add|insert|append)\s+(?:a\s+|an\s+|the\s+|new\s+)?(?:node|step|stage|service|actor|participant|decision|branch|edge|link|connection|subgraph|group)\b|(?:connect|link|wire)\s+[\w"'` -]{1,64}\s+(?:to|into|->|→)\s+[\w"'` -]{1,64}|(?:remove|delete|drop)\s+(?:the\s+)?(?:node|step|stage|edge|link|connection|subgraph|group)\b|(?:rename|relabel)\s+(?:the\s+)?(?:node|step|stage|actor|service)?\s*[\w"'` -]{1,64}\s+to\s+[\w"'` -]{1,64})/i
const explicitConnectors = /\s*(?:->|→)\s*|\s+(?:connects? to|flows? (?:in)?to|leads? to|feeds? into)\s+/i
const explicitFigureSubject = /\b(robot|droid|human|person|developer|coder|computer|laptop|monitor|workstation|circle|oval|ellipse|rectangle|box|square|triangle|diamond|star|cloud|tree|house|sun)\b/gi
const canvasTokens = new Set(['@canvas', '#canvas', '@source.frontmatter', '@source.body', '#frontmatter', '#runtime-ready'])

const bareSketchIllustrationPrefix = /^(?:please\s+)?(?:sketch|draw)\b/i
const diagramDomainCue = /\b(?:diagram|flowchart|workflow|pipeline|architecture|sequence|er\s+diagram|entity[-\s]+relationship|class\s+diagram|state\s+diagram|mind\s*map|gantt|git\s*graph|topology|dataflow|graph|process|system|network|service|microservice|api|oauth\w*|auth\w*|login|checkout|step|steps|stage|stages|node|nodes|edge|edges|branch|subgraph)\b/i

/** True when a drawing/refinement prompt describes a structured diagram rather than a bare vector figure sketch. */
export function isStructuredDiagramAuthoringPrompt(prompt: string): boolean {
  if (isExplicitLocalCanvasSyntax(prompt)) return false
  const trimmed = prompt.trim()
  if (!trimmed) return false
  if (bareSketchIllustrationPrefix.test(trimmed) && !diagramDomainCue.test(trimmed)) return false
  return true
}
export function isExplicitLocalCanvasSyntax(prompt: string): boolean {
  const body = prompt.trim().replace(/^(?:please\s+)?(?:sketch|draw|diagram)\b\s*:?\s*/i, '').replace(/[.!?]+$/, '').trim()
  if (!body || body.length > 2000) return false
  if (/^path(?:\s+"([^"\n]{1,64})")?\s*:\s*(.+)$/i.test(body)) return true
  if (/^(?:(?:a|the)\s+)?(?:freehand\s+)?(?:stroke|line)\b/i.test(body) && /\(\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\)/.test(body)) {
    return true
  }
  if (explicitConnectors.test(body)) return true
  if (!/^(?:please\s+)?(?:sketch|draw)\b/i.test(prompt.trim())) return false
  const matches = [...body.matchAll(explicitFigureSubject)]
  if (!matches.length || matches.length > 12) return false
  const remainder = body
    .replace(explicitFigureSubject, '')
    .replace(/\b(?:a|an|the|at|on|of|to|from|with|and|or|by|in|beside|next|above|below|under|over|left|right|shared|using|pair[- ](?:programming|coding)|side[- ]by[- ]side)\b/gi, '')
    .replace(/\b(?:red|orange|yellow|green|blue|purple|pink|teal|white|black)\b/gi, '')
    .replace(/[\s,.&-]/g, '')
  return remainder === ''
}

/** Draw directly or through the existing Canvas command, binding and meaning. */
export function readCanvasDrawingRequest(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  if (!/^[/#@]/.test(text) && (drawingIntent.test(text) || naturalLanguageDiagramCreateIntent.test(text))) {
    return text
  }
  const command = /^\/canvas\.project\b((?:\s+[@#][\w.-]+)+)(?:\s+([\s\S]*))?$/i.exec(text)
  if (!command) return null
  const tokens = command[1].trim().toLowerCase().split(/\s+/)
  if (!tokens.includes('@canvas') || !tokens.includes('#canvas') || tokens.some(t => !canvasTokens.has(t))) return null
  const body = (command[2] || '').trim()
  if (isCanvasSourceProjection(input) && (body.startsWith('---') || !body)) return null
  return body
}

export function isCanvasDrawingRequest(input: string): boolean {
  return readCanvasDrawingRequest(input) !== null
}

export function readCanvasDiagramRefinementRequest(input: string, hasEditableDiagram: boolean): string | null {
  if (!hasEditableDiagram) return null
  const text = input.trim()
  if (!text || /^[/#@]/.test(text)) return null
  if (/\b(?:card|cards|widget|widgets|probe[-\s]?tree)\b/i.test(text)) return null
  if (/^(?:what|why|how|explain|summarize|describe|tell\s+me)\b/i.test(text)) return null
  return naturalLanguageDiagramRefinementIntent.test(text) ? text : null
}

export function isCanvasDiagramRefinementRequest(input: string, hasEditableDiagram: boolean): boolean {
  return readCanvasDiagramRefinementRequest(input, hasEditableDiagram) !== null
}

export async function resolveEditedCanvasPresetBody(prompt: string): Promise<string> {
  // Typing into the command line can leave its original catalog example below the edit.
  // Strip only a complete, unmodified example that follows the user's own paragraph.
  if (/\n\s*\n/.test(prompt)) {
    const preset = await loadPromptPresetInvocation('canvas-sketch')
    const example = preset.ok ? readCanvasDrawingRequest(preset.prompt) : null
    if (example && prompt.endsWith(example)) {
      const prefix = prompt.slice(0, -example.length)
      if (/\n\s*\n\s*$/.test(prefix) && prefix.trim()) return prefix.trimEnd()
    }
  }
  return prompt
}
