type Link = { source: string; target: string; label: string }
type TextDiagram = { labels: string[]; links: Link[] }

const connector = /^(?:\s*(?:->|→)\s*|\s*-\[([^\]\r\n]{1,40})\]->\s*|\s+(?:connects? to|flows? (?:in)?to|leads? to|feeds? into|followed by|then)\s+)/i
const syntaxHint = 'Use short step names joined by →, optionally -[label]->, and separate branches with semicolons.'

// Quoted step names may contain separators. Only double quotes introduce a quoted name.
function readChains(text: string): { labels: string[]; links: string[] }[] {
  const chains: { labels: string[]; links: string[] }[] = []
  let labels: string[] = [], links: string[] = [], position = 0
  const whitespace = () => { while (position < text.length && /[ \t\r]/.test(text[position]!)) position++ }
  while (position < text.length) {
    whitespace()
    if (position >= text.length) break
    let label = ''
    if (text[position] === '"') {
      const start = position++
      let closed = false
      while (position < text.length) {
        const char = text[position++]!
        if (char === '\\') { position++; continue }
        if (char === '"') { closed = true; break }
      }
      if (!closed) throw new Error(syntaxHint)
      try { label = JSON.parse(text.slice(start, position)) as string } catch { throw new Error(syntaxHint) }
    } else {
      const start = position
      while (position < text.length && !/[;\n]/.test(text[position]!) && !connector.test(text.slice(position))) position++
      label = text.slice(start, position)
    }
    label = label.trim()
    if (!label || label.length > 80 || /[\u0000-\u001f]/.test(label)) throw new Error(syntaxHint)
    labels.push(label)
    const afterLabel = position
    whitespace()
    if (position >= text.length || /[;\n]/.test(text[position]!)) {
      if (labels.length < 2) throw new Error(syntaxHint)
      chains.push({ labels, links })
      labels = []; links = []
      while (position < text.length && /[;\n \t\r]/.test(text[position]!)) position++
      continue
    }
    position = afterLabel
    const match = connector.exec(text.slice(position))
    if (!match) throw new Error(syntaxHint)
    const labelText = (match[1] || 'next').trim()
    if (!labelText) throw new Error(syntaxHint)
    links.push(labelText)
    position += match[0].length
    if (position >= text.length || /[;\n]/.test(text[position]!)) throw new Error(syntaxHint)
  }
  if (labels.length) throw new Error(syntaxHint)
  return chains
}

export function readCanvasTextDiagram(text: string, paths?: string[][]): TextDiagram {
  if (text.length > 2000) throw new Error(syntaxHint)
  const chains = paths
    ? paths.map(labels => ({ labels, links: labels.slice(1).map(() => 'next') }))
    : readChains(text)
  if (!chains.length || chains.length > 32) throw new Error(syntaxHint)
  const labels: string[] = [], links: Link[] = []
  const names = new Map<string, string>(), pairs = new Map<string, string>()
  for (const chain of chains) {
    if (chain.labels.length < 2 || chain.labels.length > 32) throw new Error(syntaxHint)
    const normalized = chain.labels.map(raw => {
      if (typeof raw !== 'string') throw new Error(syntaxHint)
      const label = raw.trim()
      if (!label || label.length > 80 || /[\u0000-\u001f]/.test(label)) throw new Error(syntaxHint)
      const key = label.toLowerCase(), existing = names.get(key)
      if (existing) return existing
      if (labels.length >= 32) throw new Error('A local diagram supports up to 32 steps.')
      names.set(key, label); labels.push(label)
      return label
    })
    for (let i = 1; i < normalized.length; i++) {
      const source = normalized[i - 1]!, target = normalized[i]!, label = chain.links[i - 1]!
      const key = JSON.stringify([source, target]), previous = pairs.get(key)
      if (previous && previous !== label) throw new Error('A connection has conflicting labels. Use one label per step pair.')
      if (previous) continue
      if (links.length >= 64) throw new Error('A local diagram supports up to 64 connections.')
      pairs.set(key, label); links.push({ source, target, label })
    }
  }
  return { labels, links }
}

// Breadth-first layers keep branches together and terminate for cyclic diagrams.
export function layoutCanvasTextDiagram(diagram: TextDiagram) {
  const incoming = new Set(diagram.links.map(link => link.target))
  const roots = diagram.labels.filter(label => !incoming.has(label))
  const depth = new Map<string, number>(), queue = roots.length ? [...roots] : [diagram.labels[0]!]
  for (const label of queue) depth.set(label, 0)
  for (let i = 0; i < queue.length; i++) {
    const label = queue[i]!
    for (const link of diagram.links) {
      if (link.source !== label || depth.has(link.target)) continue
      depth.set(link.target, depth.get(label)! + 1)
      queue.push(link.target)
    }
  }
  let nextLayer = Math.max(0, ...depth.values()) + 1
  for (const label of diagram.labels) if (!depth.has(label)) depth.set(label, nextLayer++)
  const rows = new Map<number, number>()
  return new Map(diagram.labels.map(label => {
    const column = depth.get(label)!, row = rows.get(column) ?? 0
    rows.set(column, row + 1)
    return [label, { x: column * 210, y: row * 125 }] as const
  }))
}
