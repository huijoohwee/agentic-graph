import {
  parseSequence,
  SEQUENCE_LIMITS,
  sequenceSourceKey,
  type SequenceEvent,
  type SequenceParticipant,
} from './sequenceModel'
import type { MermaidParserContext } from '@/features/parsers/markdownJsonLdMermaidParser'

type ProjectedSequence = {
  participants: SequenceParticipant[]
  events: SequenceEvent[]
}

const BLOCK_OPEN_RE = /^(?:alt|loop|opt|par|critical|break|rect|box)\b(?:\s+(.*))?$/i
const BLOCK_MID_RE = /^(?:else|and|option)\b(?:\s+(.*))?$/i
const MESSAGE_ARROW_RE = /^([A-Za-z_][\w.-]*?|"[^"]+")\s*(<<-->>|<<->>|-->>|->>|--\)|-\)|--x|-x|-->|->)\s*([+-])?\s*([A-Za-z_][\w.-]*|"[^"]+")\s*:\s*(.*)$/

const unquoteActorId = (raw: string): string => {
  const s = String(raw || '').trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).trim()
  return s
}

/**
 * Resilient sequence graph extractor used when `parseSequence` emits playback diagnostics
 * (e.g. `loop`, `opt`, `par`, `rect`, `box`, `title`, `%%{init}%%`, `->>+`, `-x`), so
 * graph projection never drops 100% of participants/edges on valid Mermaid syntax.
 */
export function parseSequenceForGraphProjection(code: string, scope = 'sequence'): ProjectedSequence {
  const strict = parseSequence(code, scope)
  if (strict.diagnostics.length === 0) {
    return { participants: strict.participants, events: strict.events }
  }

  const key = `${scope}:${sequenceSourceKey(code)}`
  const participants: SequenceParticipant[] = []
  const events: SequenceEvent[] = []
  const people = new Map<string, SequenceParticipant>()
  const branchStack: string[] = []

  const ensurePerson = (rawId: string, line: number, rawLabel?: string, actor = false): string | null => {
    const id = unquoteActorId(rawId)
    if (!id) return null
    const existing = people.get(id)
    if (existing) {
      if (rawLabel && existing.label === existing.id) existing.label = rawLabel.trim() || existing.label
      return id
    }
    if (people.size >= SEQUENCE_LIMITS.participants * 2) return null
    const label = (rawLabel ? rawLabel.trim() : '') || id
    const entry: SequenceParticipant = { id, label, actor, line }
    people.set(id, entry)
    participants.push(entry)
    return id
  }

  const lines = String(code || '').split('\n')
  let i = 0
  // Skip optional YAML frontmatter block (`--- ... ---`) and leading `%%{init}%%` / comments.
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

  let sawHeader = false
  for (; i < lines.length; i += 1) {
    const line = i + 1
    const text = String(lines[i] || '').trim()
    if (!text || text.startsWith('%%')) continue
    if (!sawHeader) {
      if (/^sequenceDiagram\b/i.test(text)) {
        sawHeader = true
        continue
      }
      return { participants: [], events: [] }
    }
    if (/^(?:autonumber|title|accTitle|accDescr|link|links|properties|destroy)\b/i.test(text)) continue
    const declMatch = /^(?:create\s+)?(participant|actor)\s+("[^"]+"|[A-Za-z_][\w.-]*)(?:\s+as\s+(.+))?$/i.exec(text)
    if (declMatch) {
      ensurePerson(declMatch[2]!, line, declMatch[3], declMatch[1]!.toLowerCase() === 'actor')
      continue
    }
    if (/^(?:activate|deactivate)\s+/i.test(text)) continue
    const openMatch = BLOCK_OPEN_RE.exec(text)
    if (openMatch) {
      branchStack.push(`${key}:block:${line}`)
      continue
    }
    const midMatch = BLOCK_MID_RE.exec(text)
    if (midMatch) {
      if (branchStack.length > 0) branchStack[branchStack.length - 1] = `${key}:branch:${line}`
      continue
    }
    if (/^end\b/i.test(text)) {
      branchStack.pop()
      continue
    }
    const noteMatch = /^Note\s+(?:over|right of|left of)\s+([^:]+):\s*(.+)$/i.exec(text)
    if (noteMatch) {
      const actorTokens = String(noteMatch[1] || '').split(',').map(s => s.trim()).filter(Boolean)
      const from = ensurePerson(actorTokens[0] || '', line)
      const to = ensurePerson(actorTokens[1] || actorTokens[0] || '', line)
      if (from && to && events.length < SEQUENCE_LIMITS.events * 2) {
        events.push({
          id: `${key}:event:${line}`,
          ordinal: events.length + 1,
          line,
          from,
          to,
          arrow: '',
          label: String(noteMatch[2] || '').trim(),
          branches: [...branchStack],
          kind: 'note',
          protocol: '',
        })
      }
      continue
    }
    const msgMatch = MESSAGE_ARROW_RE.exec(text)
    if (msgMatch) {
      const from = ensurePerson(msgMatch[1]!, line)
      const arrow = msgMatch[2]!
      const to = ensurePerson(msgMatch[4]!, line)
      const label = String(msgMatch[5] || '').trim()
      if (from && to && events.length < SEQUENCE_LIMITS.events * 2) {
        events.push({
          id: `${key}:event:${line}`,
          ordinal: events.length + 1,
          line,
          from,
          to,
          arrow,
          label,
          branches: [...branchStack],
          kind: arrow.endsWith(')') ? 'async' : arrow.startsWith('--') ? 'reply' : 'call',
          protocol: /^\[([^\]]+)\]/.exec(label)?.[1] || '',
        })
      }
    }
  }

  return { participants, events }
}

/** Projects explicit authored order; temporal order is never inferred from topology. */
export function projectSequenceGraph(code: string, ctx: MermaidParserContext): void {
  const scope = ctx.diagramId || `${ctx.docId}:${ctx.diagramScope || 'block'}:${ctx.startIndex}`
  const model = parseSequenceForGraphProjection(code, scope)
  if (model.participants.length === 0 && model.events.length === 0) return
  const sequenceSource = sequenceSourceKey(code.trim())
  const sequenceDiagram = `${ctx.gid}:${scope}`
  const nodeId = (id: string) => `sequence:${ctx.gid}:${scope}:participant:${id}`
  for (const p of model.participants) {
    ctx.ensureNode({
      '@id': nodeId(p.id),
      '@type': 'MermaidNode',
      labels: ['MermaidNode'],
      name: p.label,
      properties: {
        nodeName: p.id,
        label: p.label,
        mermaidDiagramId: ctx.diagramId,
        mermaidScope: ctx.diagramScope || 'block',
        ...(ctx.diagramScope === 'frontmatter' ? { isMermaidFrontmatter: true } : {}),
        sequenceParticipant: true,
        sequenceSource,
        sequenceDiagram,
      },
      metadata: ctx.mkMeta(ctx.startIndex + p.line - 1, ctx.startIndex + p.line - 1),
    })
    ctx.addRel(ctx.docId, 'hasMermaidNode', nodeId(p.id))
  }
  for (const event of model.events) {
    ctx.addRel(nodeId(event.from), 'pointsTo', nodeId(event.to), {
      sequenceEventId: event.id,
      sequenceOrdinal: event.ordinal,
      label: event.label,
      sequenceArrow: event.arrow,
      sequenceBranches: event.branches,
      mermaidDiagramId: ctx.diagramId,
      sequenceSource,
      sequenceDiagram,
      sequenceKind: event.kind,
      sequenceProtocol: event.protocol,
      sourceLine: ctx.startIndex + event.line - 1,
    })
  }
}
