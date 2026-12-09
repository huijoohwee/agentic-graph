import { hashStringToHex } from '@/lib/hash/stringHash'
import { projectSequenceGraph } from '@/features/sequence/sequenceGraphProjection'
import { slugify } from './markdownJsonLdUtils'
import { readMermaidDiagramKind } from 'grph-shared/markdown/mermaidInput'
import { parseExtendedMermaidFamily } from './markdownJsonLdMermaidExtendedFamilies'
import {
  mapMermaidShapeToPrimitive,
  mergeMermaidNamedStyles,
  normalizeMermaidLinkStyle,
  parseMermaidNodeString,
  parseMermaidStyleString,
  readMermaidEdgeRelationProps,
} from './markdownJsonLdMermaidParser.helpers'

export interface MermaidParserContext {
  gid: string
  docId: string
  diagramId?: string
  diagramScope?: 'frontmatter' | 'block'
  startIndex: number
  ensureNode: (node: Record<string, unknown>) => void
  addRel: (src: string, key: string, tgt: string, relationProps?: Record<string, unknown>) => void
  mkMeta: (startLine: number, endLine: number) => Record<string, unknown>
}

const splitTopLevelByChar = (input: string, delimiter: ';' | '&'): string[] => {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | '`' | null = null
  let bracketDepth = 0
  let parenDepth = 0
  let braceDepth = 0
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!
    const prev = i > 0 ? input[i - 1] : ''
    if (quote) {
      cur += ch
      if (ch === quote && prev !== '\\') quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      cur += ch
      continue
    }
    if (ch === '[') bracketDepth += 1
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1)
    else if (ch === '(') parenDepth += 1
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1)
    else if (ch === '{') braceDepth += 1
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1)

    if (ch === delimiter && bracketDepth === 0 && parenDepth === 0 && braceDepth === 0) {
      if (cur.trim()) out.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

export const parseMermaidFrontmatter = (code: string, ctx: MermaidParserContext): void => {
  const diagramKind = readMermaidDiagramKind(code)
  if (diagramKind === 'sequence') {
    projectSequenceGraph(code, ctx)
    return
  }
  if (parseExtendedMermaidFamily(diagramKind, code, ctx)) return
  if (diagramKind !== 'flowchart') return

  const { gid, docId, diagramId, diagramScope, startIndex, ensureNode, addRel, mkMeta } = ctx
  const scope: 'frontmatter' | 'block' = diagramScope === 'frontmatter' ? 'frontmatter' : 'block'
  const isFrontmatter = scope === 'frontmatter'

  const lines = String(code || '').split('\n')
  if (lines.length === 0) return

  const diagramKey = diagramId ? hashStringToHex(diagramId) : 'd'
  const mermaidNodeIdsByName = new Map<string, string>()
  const mermaidSubgraphIdsByName = new Map<string, string>()
  const docSubgraphIds = new Set<string>()
  const classDefs = new Map<string, Record<string, unknown>>()
  const nodeClasses = new Map<string, Set<string>>()
  const directStylesByName = new Map<string, Record<string, unknown>>()
  const linkStylesByIndex = new Map<number, Record<string, unknown>>()
  let defaultLinkStyle: Record<string, unknown> | null = null
  const subgraphStack: Array<{ name: string; id: string }> = []

  // Expand lines into statements (skipping optional leading `--- ... ---` frontmatter).
  const statements: Array<{ text: string; lineIndex: number }> = []
  for (let i = 0; i < lines.length; i += 1) {
    const rawTrimmed = String(lines[i] || '').trim()
    if (!rawTrimmed || rawTrimmed.startsWith('%%')) continue
    if (i === 0 && rawTrimmed === '---') {
      let close = -1
      for (let j = 1; j < lines.length; j += 1) {
        if (String(lines[j] || '').trim() === '---') {
          close = j
          break
        }
      }
      if (close >= 0) {
        i = close
        continue
      }
    }
    for (const stmt of splitTopLevelByChar(rawTrimmed, ';')) {
      if (stmt && !stmt.startsWith('%%')) statements.push({ text: stmt, lineIndex: i })
    }
  }

  const getMergedClassStyles = (nodeName: string): Record<string, unknown> => {
    const classes = nodeClasses.get(nodeName)
    if (!classes) return {}
    let mergedStyles: Record<string, unknown> = {}
    classes.forEach(cls => {
      const def = classDefs.get(cls)
      if (def) mergedStyles = { ...mergedStyles, ...def }
    })
    return mergedStyles
  }

  for (const { text: trimmed } of statements) {
    if (trimmed.startsWith('classDef ')) {
      const parts = trimmed.substring(9).trim().split(/\s+/)
      const className = parts[0]
      const styleStr = parts.slice(1).join(' ')
      if (className && styleStr) classDefs.set(className, parseMermaidStyleString(styleStr))
      continue
    }
    if (trimmed.startsWith('class ')) {
      const parts = trimmed.substring(6).trim().replace(/;$/, '').split(/\s+/)
      if (parts.length < 2) continue
      const classNamesStr = parts[parts.length - 1]
      const nodesStr = parts.slice(0, parts.length - 1).join(' ')
      const nodeNames = nodesStr.split(',').map(s => s.trim()).filter(Boolean)
      const classNames = String(classNamesStr || '').split(',').map(s => s.trim()).filter(Boolean)
      if (!nodeNames.length || !classNames.length) continue
      for (const nodeName of nodeNames) {
        if (!nodeClasses.has(nodeName)) nodeClasses.set(nodeName, new Set())
        const set = nodeClasses.get(nodeName)!
        for (const cn of classNames) set.add(cn)
      }
      continue
    }
    if (trimmed.startsWith('style ')) {
      const match = /^style\s+([A-Za-z0-9_.-]+)\s+(.+)$/.exec(trimmed)
      if (match) {
        mergeMermaidNamedStyles(directStylesByName, String(match[1] || '').trim(), parseMermaidStyleString(String(match[2] || '').trim()))
      }
      continue
    }
    if (trimmed.startsWith('linkStyle ')) {
      const match = /^linkStyle\s+([^\s]+)\s+(.+)$/.exec(trimmed)
      if (match) {
        const indexesToken = String(match[1] || '').trim()
        const style = normalizeMermaidLinkStyle(parseMermaidStyleString(String(match[2] || '').trim()))
        if (indexesToken.toLowerCase() === 'default') {
          defaultLinkStyle = { ...(defaultLinkStyle || {}), ...style }
        } else {
          for (const part of indexesToken.split(',').map(s => s.trim()).filter(Boolean)) {
            const n = Number(part)
            if (!Number.isFinite(n) || n < 0) continue
            const index = Math.floor(n)
            linkStylesByIndex.set(index, { ...(linkStylesByIndex.get(index) || {}), ...style })
          }
        }
      }
    }
  }

  const getOrCreateNode = (
    name: string,
    label: string | null,
    lineIndex: number,
    className?: string,
    shape?: string | null,
  ): string => {
    const safeName = name.trim()
    if (!safeName) return ''
    const existing = mermaidNodeIdsByName.get(safeName)
    if (existing) return existing

    const nodeId = `mermaid:${gid}:${diagramKey}:${slugify(safeName)}`
    mermaidNodeIdsByName.set(safeName, nodeId)
    const currentSubgraph = subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1] : null
    const primitive = mapMermaidShapeToPrimitive(shape)
    const canonicalShape = typeof shape === 'string' ? shape.trim().toLowerCase() : ''
    const visualShape =
      canonicalShape === 'circle' || canonicalShape === 'rect' || canonicalShape === 'diamond' || canonicalShape === 'hex'
        ? canonicalShape
        : 'rect'
    const nodeProps: Record<string, unknown> = {
      nodeName: safeName,
      label: label ?? safeName,
      'visual:layer': Math.max(1, subgraphStack.length + 1),
      'visual:nestingDepth': subgraphStack.length,
      'visual:shape': visualShape,
      'visual:shapeCanonical': primitive,
      'frontmatter:primitive': primitive,
      mermaidScope: scope,
      ...(isFrontmatter ? { isMermaidFrontmatter: true } : {}),
      ...(diagramId ? { mermaidDiagramId: diagramId } : {}),
    }

    if (currentSubgraph) {
      nodeProps.mermaidSubgraphName = currentSubgraph.name
      nodeProps['visual:parentId'] = currentSubgraph.id
      nodeProps['visual:topParentId'] = subgraphStack[0]!.id
      addRel(currentSubgraph.id, 'hasMermaidNode', nodeId)
    }

    let classStyles = getMergedClassStyles(safeName)
    if (className) {
      const extra = classDefs.get(className)
      if (extra) classStyles = { ...classStyles, ...extra }
    }
    const directStyles = directStylesByName.get(safeName) || {}

    ensureNode({
      '@id': nodeId,
      '@type': 'MermaidNode',
      labels: ['MermaidNode'],
      name: label || safeName,
      chunk_text: (label || safeName).slice(0, 800),
      properties: { ...nodeProps, ...classStyles, ...directStyles },
      metadata: mkMeta(startIndex + lineIndex, startIndex + lineIndex),
    })
    addRel(docId, 'hasMermaidNode', nodeId)
    return nodeId
  }

  const ensureSubgraph = (name: string, label: string | null, lineIndex: number): string => {
    const safeName = name.trim()
    if (!safeName) return ''
    const existing = mermaidSubgraphIdsByName.get(safeName)
    if (existing) return existing

    const subgraphId = `mermaid:${gid}:${diagramKey}:subgraph:${slugify(safeName)}`
    mermaidSubgraphIdsByName.set(safeName, subgraphId)
    const display = label || safeName
    const parent = subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1] : null
    const classStyles = getMergedClassStyles(safeName)
    const directStyles = directStylesByName.get(safeName) || {}
    ensureNode({
      '@id': subgraphId,
      '@type': 'MermaidSubgraph',
      labels: ['MermaidSubgraph'],
      name: display,
      chunk_text: display.slice(0, 800),
      subgraphName: safeName,
      label: display,
      properties: {
        subgraphName: safeName,
        nodeName: safeName,
        'frontmatter:primitive': 'cluster',
        'visual:layer': Math.max(1, subgraphStack.length + 1),
        'visual:nestingDepth': subgraphStack.length,
        'visual:shape': 'group',
        'visual:shapeCanonical': 'cluster',
        mermaidScope: scope,
        ...(isFrontmatter ? { isMermaidFrontmatter: true } : {}),
        ...(diagramId ? { mermaidDiagramId: diagramId } : {}),
        'visual:topParentId': subgraphStack.length > 0 ? subgraphStack[0]!.id : subgraphId,
        ...(parent ? { mermaidSubgraphName: parent.name, 'visual:parentId': parent.id } : {}),
        ...classStyles,
        ...directStyles,
      },
      metadata: mkMeta(startIndex + lineIndex, startIndex + lineIndex),
    })
    if (parent) {
      addRel(parent.id, 'hasMermaidSubgraph', subgraphId)
    } else if (!docSubgraphIds.has(subgraphId)) {
      docSubgraphIds.add(subgraphId)
      addRel(docId, 'hasMermaidSubgraph', subgraphId)
    }
    return subgraphId
  }

  const arrowRegex =
    /\s*((?:--+|-\.-+|==+)(?:\s+[^|]+\s+)(?:--+|-\.-+|==+)>?|(?:--+|-\.-+|==+|o--+o|x--+x|<--+>)(?:>)?(?:\s*\|[^|]+\|\s*)?)\s*/

  let mermaidEdgeIndex = 0
  for (const { text: trimmed, lineIndex: i } of statements) {
    if (/^(?:graph|flowchart)\b/i.test(trimmed)) continue
    if (/^direction\s+(?:TB|TD|BT|RL|LR)\b/i.test(trimmed)) continue
    if (/^(?:classDef|class|style|linkStyle)\s+/.test(trimmed)) continue

    if (trimmed.toLowerCase().startsWith('subgraph ')) {
      const unquote = (raw: string): string => {
        const v = String(raw || '').trim()
        return v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
          ? v.slice(1, -1)
          : v
      }
      const m =
        /^subgraph\s+([A-Za-z0-9_.-]+)(?:\s*\[([^\]]+)\]|\s+"([^"]+)")?/.exec(trimmed) ||
        /^subgraph\s+"([^"]+)"$/.exec(trimmed) ||
        /^subgraph\s+(.+)$/.exec(trimmed)
      if (m) {
        const hasExplicitId = m.length > 1 && /^[A-Za-z0-9_.-]+$/.test(String(m[1] || '').trim())
        const id = hasExplicitId ? String(m[1] || '').trim() : slugify(String(m[1] || '').trim() || `subgraph-${i + 1}`)
        const labelRaw = hasExplicitId ? String(m[3] || m[2] || m[1] || '') : String(m[1] || '')
        const label = unquote(labelRaw) || id
        const subgraphId = ensureSubgraph(id, label, i)
        subgraphStack.push({ name: id, id: subgraphId })
      }
      continue
    }

    if (trimmed.toLowerCase() === 'end') {
      subgraphStack.pop()
      continue
    }

    const clickMatch =
      /^click\s+([A-Za-z0-9_.-]+)\s+(?:href\s+)?(?:"(#[^"]+)"|'(#[^']+)')(?:\s+(?:"[^"]*"|'[^']*'))?\s*$/i.exec(trimmed)
    if (clickMatch) {
      const nodeName = String(clickMatch[1] || '').trim()
      const href = String(clickMatch[2] || clickMatch[3] || '').trim()
      const anchor = href.startsWith('#') ? href.slice(1).trim() : ''
      const nodeId = nodeName ? mermaidNodeIdsByName.get(nodeName) : undefined
      if (nodeId && anchor) addRel(nodeId, 'pointsTo', `anchor:${gid}:${anchor}`)
      continue
    }

    const parts = trimmed.split(arrowRegex)
    if (parts.length === 1) {
      for (const token of splitTopLevelByChar(parts[0] || '', '&')) {
        const nodeDef = parseMermaidNodeString(token)
        if (nodeDef) getOrCreateNode(nodeDef.name, nodeDef.label, i, nodeDef.className, nodeDef.shape)
      }
    } else {
      let currentSrcNames: string[] = []
      for (const token of splitTopLevelByChar(parts[0] || '', '&')) {
        const n0 = parseMermaidNodeString(token)
        if (n0) {
          getOrCreateNode(n0.name, n0.label, i, n0.className, n0.shape)
          currentSrcNames.push(n0.name)
        }
      }

      for (let k = 1; k < parts.length; k += 2) {
        const nextGroupStr = parts[k + 1]
        if (!nextGroupStr) continue
        const nextTargetNames: string[] = []
        for (const token of splitTopLevelByChar(nextGroupStr, '&')) {
          const nNext = parseMermaidNodeString(token)
          if (nNext) {
            getOrCreateNode(nNext.name, nNext.label, i, nNext.className, nNext.shape)
            nextTargetNames.push(nNext.name)
          }
        }
        if (currentSrcNames.length > 0 && nextTargetNames.length > 0) {
          const edgeToken = String(parts[k] || '')
          for (const srcName of currentSrcNames) {
            for (const tgtName of nextTargetNames) {
              const srcId = mermaidNodeIdsByName.get(srcName)
              const tgtId = mermaidNodeIdsByName.get(tgtName)
              if (srcId && tgtId) {
                const relationProps = {
                  ...(defaultLinkStyle || {}),
                  ...(linkStylesByIndex.get(mermaidEdgeIndex) || {}),
                  ...(readMermaidEdgeRelationProps(edgeToken) || {}),
                }
                addRel(srcId, 'pointsTo', tgtId, Object.keys(relationProps).length > 0 ? relationProps : undefined)
                mermaidEdgeIndex += 1
              }
            }
          }
          currentSrcNames = nextTargetNames
        }
      }
    }
  }
}
