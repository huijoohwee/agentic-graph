import { hashStringToHex } from '@/lib/hash/stringHash'
import type { MermaidDiagramKind } from 'grph-shared/markdown/mermaidInput'
import { slugify } from './markdownJsonLdUtils'
import type { MermaidParserContext } from './markdownJsonLdMermaidParser'

type EmitHelpers = {
  ensureNode: (name: string, label: string, lineIndex: number, shape?: 'rect' | 'circle' | 'diamond' | 'hex', parentName?: string) => string
  ensureGroup: (name: string, label: string, lineIndex: number, parentName?: string) => string
  addEdge: (srcName: string, tgtName: string, label: string, lineIndex: number) => void
}

const unquote = (raw: string): string => {
  const s = String(raw || '').trim()
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim()
  }
  return s
}

const skipMermaidPreamble = (lines: string[]): number => {
  let i = 0
  while (i < lines.length) {
    const t = String(lines[i] || '').trim()
    if (!t || t.startsWith('%%')) {
      i += 1
      continue
    }
    if (t === '---') {
      let close = -1
      for (let j = i + 1; j < lines.length; j += 1) {
        if (String(lines[j] || '').trim() === '---') {
          close = j
          break
        }
      }
      if (close >= 0) {
        i = close + 1
        continue
      }
    }
    break
  }
  return i
}

function createFamilyEmitter(kind: MermaidDiagramKind, ctx: MermaidParserContext): EmitHelpers {
  const scope: 'frontmatter' | 'block' = ctx.diagramScope === 'frontmatter' ? 'frontmatter' : 'block'
  const isFrontmatter = scope === 'frontmatter'
  const diagramKey = ctx.diagramId ? hashStringToHex(ctx.diagramId) : 'd'
  const nodeIds = new Map<string, string>()
  const groupIds = new Map<string, string>()

  const ensureGroup = (name: string, label: string, lineIndex: number, parentName?: string): string => {
    const safe = name.trim()
    if (!safe) return ''
    const existing = groupIds.get(safe)
    if (existing) return existing
    const id = `mermaid:${ctx.gid}:${diagramKey}:subgraph:${slugify(safe)}`
    groupIds.set(safe, id)
    const parentId = parentName ? groupIds.get(parentName) : undefined
    const display = label.trim() || safe
    ctx.ensureNode({
      '@id': id,
      '@type': 'MermaidSubgraph',
      labels: ['MermaidSubgraph'],
      name: display,
      chunk_text: display.slice(0, 800),
      subgraphName: safe,
      label: display,
      properties: {
        subgraphName: safe,
        nodeName: safe,
        diagramKind: kind,
        'frontmatter:primitive': 'cluster',
        'visual:layer': parentId ? 2 : 1,
        'visual:nestingDepth': parentId ? 1 : 0,
        'visual:shape': 'group',
        'visual:shapeCanonical': 'cluster',
        mermaidScope: scope,
        ...(isFrontmatter ? { isMermaidFrontmatter: true } : {}),
        ...(ctx.diagramId ? { mermaidDiagramId: ctx.diagramId } : {}),
        'visual:topParentId': parentId || id,
        ...(parentId ? { 'visual:parentId': parentId, mermaidSubgraphName: parentName } : {}),
      },
      metadata: ctx.mkMeta(ctx.startIndex + lineIndex, ctx.startIndex + lineIndex),
    })
    if (parentId) ctx.addRel(parentId, 'hasMermaidSubgraph', id)
    else ctx.addRel(ctx.docId, 'hasMermaidSubgraph', id)
    return id
  }

  const ensureNode = (
    name: string,
    label: string,
    lineIndex: number,
    shape: 'rect' | 'circle' | 'diamond' | 'hex' = 'rect',
    parentName?: string,
  ): string => {
    const safe = name.trim()
    if (!safe) return ''
    const existing = nodeIds.get(safe)
    if (existing) return existing
    const id = `mermaid:${ctx.gid}:${diagramKey}:${slugify(safe)}`
    nodeIds.set(safe, id)
    const parentId = parentName ? groupIds.get(parentName) : undefined
    const display = label.trim() || safe
    const primitive = shape === 'circle' ? 'cluster' : shape === 'hex' ? 'edge' : 'node'
    ctx.ensureNode({
      '@id': id,
      '@type': 'MermaidNode',
      labels: ['MermaidNode'],
      name: display,
      chunk_text: display.slice(0, 800),
      properties: {
        nodeName: safe,
        label: display,
        diagramKind: kind,
        'visual:layer': parentId ? 2 : 1,
        'visual:nestingDepth': parentId ? 1 : 0,
        'visual:shape': shape,
        'visual:shapeCanonical': primitive,
        'frontmatter:primitive': primitive,
        mermaidScope: scope,
        ...(isFrontmatter ? { isMermaidFrontmatter: true } : {}),
        ...(ctx.diagramId ? { mermaidDiagramId: ctx.diagramId } : {}),
        ...(parentId ? { 'visual:parentId': parentId, 'visual:topParentId': parentId, mermaidSubgraphName: parentName } : {}),
      },
      metadata: ctx.mkMeta(ctx.startIndex + lineIndex, ctx.startIndex + lineIndex),
    })
    if (parentId) ctx.addRel(parentId, 'hasMermaidNode', id)
    ctx.addRel(ctx.docId, 'hasMermaidNode', id)
    return id
  }

  const addEdge = (srcName: string, tgtName: string, label: string, lineIndex: number) => {
    const srcId = nodeIds.get(srcName) || ensureNode(srcName, srcName, lineIndex)
    const tgtId = nodeIds.get(tgtName) || ensureNode(tgtName, tgtName, lineIndex)
    if (!srcId || !tgtId) return
    const cleanLabel = label.trim()
    ctx.addRel(srcId, 'pointsTo', tgtId, {
      ...(cleanLabel ? { 'frontmatter:displayLabel': cleanLabel, label: cleanLabel } : {}),
      diagramKind: kind,
      sourceLine: ctx.startIndex + lineIndex + 1,
    })
  }

  return { ensureNode, ensureGroup, addEdge }
}

export function parseExtendedMermaidFamily(kind: MermaidDiagramKind, code: string, ctx: MermaidParserContext): boolean {
  if (
    kind !== 'er' &&
    kind !== 'class' &&
    kind !== 'state' &&
    kind !== 'mindmap' &&
    kind !== 'architecture' &&
    kind !== 'eventmodeling'
  ) {
    return false
  }
  const lines = String(code || '').split('\n')
  const headerIdx = skipMermaidPreamble(lines)
  if (headerIdx >= lines.length) return true
  const emit = createFamilyEmitter(kind, ctx)

  if (kind === 'er') {
    let inEntityBlock = false
    for (let i = headerIdx + 1; i < lines.length; i += 1) {
      const t = String(lines[i] || '').trim()
      if (!t || t.startsWith('%%') || /^direction\s+/i.test(t)) continue
      if (inEntityBlock) {
        if (t.includes('}')) inEntityBlock = false
        continue
      }
      const rel = /^("[^"]+"|[A-Za-z0-9_.-]+)\s+([|o}{]+(?:--|\.\.)[|o}{]+)\s+("[^"]+"|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/.exec(t)
      if (rel) {
        const a = unquote(rel[1]!)
        const b = unquote(rel[3]!)
        emit.ensureNode(a, a, i, 'rect')
        emit.ensureNode(b, b, i, 'rect')
        emit.addEdge(a, b, unquote(rel[4] || rel[2] || ''), i)
        continue
      }
      const ent = /^("[^"]+"|[A-Za-z0-9_.-]+)(?:\s*\[([^\]]+)\])?\s*(\{)?\s*$/.exec(t)
      if (ent) {
        const name = unquote(ent[1]!)
        emit.ensureNode(name, unquote(ent[2] || name), i, 'rect')
        if (ent[3] && !t.includes('}')) inEntityBlock = true
      }
    }
    return true
  }

  if (kind === 'class') {
    let blockDepth = 0
    let currentNamespace: string | undefined
    for (let i = headerIdx + 1; i < lines.length; i += 1) {
      const t = String(lines[i] || '').trim()
      if (!t || t.startsWith('%%') || /^(?:direction|note|style|cssClass|classDef|click|callback)\b/i.test(t)) continue
      const nsMatch = /^namespace\s+([A-Za-z0-9_.-]+)\s*\{\s*$/.exec(t)
      if (nsMatch) {
        currentNamespace = nsMatch[1]!
        emit.ensureGroup(currentNamespace, currentNamespace, i)
        continue
      }
      if (t === '}') {
        if (blockDepth > 0) blockDepth -= 1
        else currentNamespace = undefined
        continue
      }
      if (blockDepth > 0) {
        if (t.includes('{')) blockDepth += 1
        continue
      }
      const clsMatch = /^class\s+("[^"]+"|[A-Za-z0-9_~.-]+)(?:\["([^"]+)"\])?(?:\s*:::[\w-]+)?(\s*\{)?/.exec(t)
      if (clsMatch) {
        const name = unquote(clsMatch[1]!)
        emit.ensureNode(name, clsMatch[2] || name, i, 'rect', currentNamespace)
        if (clsMatch[3] && !t.endsWith('}')) blockDepth += 1
        continue
      }
      const rel = /^("[^"]+"|[A-Za-z0-9_~.-]+)(?:\s+"[^"]*")?\s*(<\|--|--\|>|\*--|o--|--\*|--o|<-->|-->|<--|\.\.>|<\|?\.\.|\.\.\|>|--)\s*(?:"[^"]*"\s+)?("[^"]+"|[A-Za-z0-9_~.-]+)(?:\s*:\s*(.*))?$/.exec(t)
      if (rel) {
        const a = unquote(rel[1]!)
        const b = unquote(rel[3]!)
        emit.ensureNode(a, a, i, 'rect', currentNamespace)
        emit.ensureNode(b, b, i, 'rect', currentNamespace)
        emit.addEdge(a, b, unquote(rel[4] || ''), i)
      }
    }
    return true
  }

  if (kind === 'state') {
    const groupStack: string[] = []
    let startCounter = 0
    let endCounter = 0
    for (let i = headerIdx + 1; i < lines.length; i += 1) {
      const t = String(lines[i] || '').trim()
      if (!t || t.startsWith('%%') || /^(?:direction|note|classDef|class|style)\b/i.test(t) || t === '--') continue
      if (t === '}') {
        groupStack.pop()
        continue
      }
      const composite = /^state\s+(?:"([^"]+)"\s+as\s+)?([A-Za-z0-9_.-]+)\s*\{\s*$/.exec(t)
      if (composite) {
        const id = composite[2]!
        emit.ensureGroup(id, composite[1] || id, i, groupStack[groupStack.length - 1])
        groupStack.push(id)
        continue
      }
      const stateDecl = /^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)(?:\s*<<(\w+)>>)?$/.exec(t)
      if (stateDecl) {
        const stereotype = (stateDecl[3] || '').toLowerCase()
        const shape = stereotype === 'choice' || stereotype === 'fork' || stereotype === 'join' ? 'diamond' : 'rect'
        emit.ensureNode(stateDecl[2]!, stateDecl[1]!, i, shape, groupStack[groupStack.length - 1])
        continue
      }
      const trans = /^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/.exec(t)
      if (trans) {
        const parent = groupStack[groupStack.length - 1]
        const rawSrc = trans[1]!
        const rawTgt = trans[2]!
        const src = rawSrc === '[*]' ? `start_${++startCounter}` : rawSrc
        const tgt = rawTgt === '[*]' ? `end_${++endCounter}` : rawTgt
        emit.ensureNode(src, rawSrc === '[*]' ? 'Start' : src, i, rawSrc === '[*]' ? 'circle' : 'rect', parent)
        emit.ensureNode(tgt, rawTgt === '[*]' ? 'End' : tgt, i, rawTgt === '[*]' ? 'circle' : 'rect', parent)
        emit.addEdge(src, tgt, String(trans[3] || '').trim(), i)
      }
    }
    return true
  }

  if (kind === 'mindmap') {
    const stack: Array<{ indent: number; name: string }> = []
    for (let i = headerIdx + 1; i < lines.length; i += 1) {
      const raw = String(lines[i] || '')
      const trimmed = raw.trim()
      if (!trimmed || trimmed.startsWith('%%') || /^::icon\b/i.test(trimmed)) continue
      const indent = (raw.match(/^\s*/) || [''])[0]!.replace(/\t/g, '  ').length
      const cleanedLabel = trimmed
        .replace(/^[A-Za-z0-9_.-]*\(\((.+)\)\)$/, '$1')
        .replace(/^[A-Za-z0-9_.-]*\[(.+)\]$/, '$1')
        .replace(/^[A-Za-z0-9_.-]*\((.+)\)$/, '$1')
        .replace(/^[A-Za-z0-9_.-]*\{\{(.+)\}\}$/, '$1')
        .trim()
      const nodeName = `mm_${i}_${slugify(cleanedLabel || `item_${i}`)}`
      const shape = /\(\(.+\)\)/.test(trimmed) ? 'circle' : /\{\{.+\}\}/.test(trimmed) ? 'hex' : 'rect'
      emit.ensureNode(nodeName, unquote(cleanedLabel), i, shape)
      while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) stack.pop()
      if (stack.length > 0) emit.addEdge(stack[stack.length - 1]!.name, nodeName, '', i)
      stack.push({ indent, name: nodeName })
    }
    return true
  }

  if (kind === 'architecture') {
    for (let i = headerIdx + 1; i < lines.length; i += 1) {
      const t = String(lines[i] || '').trim()
      if (!t || t.startsWith('%%')) continue
      const grp = /^group\s+([A-Za-z0-9_.-]+)(?:\([^)]*\))?(?:\[([^\]]+)\])?(?:\s+in\s+([A-Za-z0-9_.-]+))?/i.exec(t)
      if (grp) {
        emit.ensureGroup(grp[1]!, grp[2] || grp[1]!, i, grp[3])
        continue
      }
      const svc = /^(?:service|junction)\s+([A-Za-z0-9_.-]+)(?:\([^)]*\))?(?:\[([^\]]+)\])?(?:\s+in\s+([A-Za-z0-9_.-]+))?/i.exec(t)
      if (svc) {
        const isJunction = /^junction\b/i.test(t)
        emit.ensureNode(svc[1]!, svc[2] || svc[1]!, i, isJunction ? 'circle' : 'rect', svc[3])
        continue
      }
      const link = /^([A-Za-z0-9_.-]+)(?:\{group\})?(?::[TBLR])?\s*(<-->|-->|<--|--)\s*(?:[TBLR]:)?([A-Za-z0-9_.-]+)(?:\{group\})?/i.exec(t)
      if (link) {
        emit.addEdge(link[1]!, link[3]!, '', i)
      }
    }
    return true
  }

  if (kind === 'eventmodeling') {
    let prevStep: string | null = null
    for (let i = headerIdx + 1; i < lines.length; i += 1) {
      const t = String(lines[i] || '').trim()
      if (!t || t.startsWith('%%')) continue
      const tf = /^tf\s+(\S+)\s+(ui|cmd|evt|rm|aut|prc)\s+([A-Za-z0-9_.-]+)(?:\s+(.*))?$/i.exec(t)
      if (tf) {
        const role = tf[2]!.toLowerCase()
        const name = `${tf[1]}_${tf[3]}`
        const shape = role === 'evt' ? 'hex' : role === 'cmd' ? 'diamond' : 'rect'
        emit.ensureNode(name, `${tf[3]} (${role.toUpperCase()})`, i, shape)
        if (prevStep) emit.addEdge(prevStep, name, tf[1]!, i)
        prevStep = name
        continue
      }
      const flowRel = /^([A-Za-z0-9_.-]+)\s*-->\s*([A-Za-z0-9_.-]+)(?:\s*:\s*(.*))?$/.exec(t)
      if (flowRel) {
        emit.addEdge(flowRel[1]!, flowRel[2]!, flowRel[3] || '', i)
      }
    }
    return true
  }

  return false
}
