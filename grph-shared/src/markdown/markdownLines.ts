export const splitLines = (value: unknown): string[] => String(value ?? '').replace(/\r\n?/g, '\n').split('\n')

/**
 * Track fenced code. A fence closes only on the same character, at least as long, with nothing after it.
 * The returned function reports whether a line belongs to a fence, its opening and closing lines included.
 */
export const createFenceTracker = (): ((line: string) => boolean) => {
  let open = ''
  return line => {
    const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (!open) {
      if (!match || (match[1]!.startsWith('`') && match[2]!.includes('`'))) return false
      open = match[1]!
      return true
    }
    if (match && match[1]![0] === open[0] && match[1]!.length >= open.length && !match[2]!.trim()) open = ''
    return true
  }
}

/** Read the fenced block that opens at `index`. An unclosed fence runs to the end, as Markdown defines. */
export const readFencedBlock = (lines: readonly string[], index: number): { language: string; code: string[]; end: number } | null => {
  const inFence = createFenceTracker()
  if (!inFence(lines[index] ?? '')) return null
  const [, marker = '', info = ''] = /^\s*(`{3,}|~{3,})\s*([^\s{]*)/.exec(lines[index]!) ?? []
  const closes = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`)
  let end = index + 1
  while (end < lines.length && !closes.test(lines[end]!)) end += 1
  return { language: info, code: lines.slice(index + 1, end), end: Math.min(end, lines.length - 1) }
}

const YAML_KEY = /^[A-Za-z_][\w.-]*[ \t]*:(?:[ \t]|$)/
const YAML_CONTINUATION = /^(?:[ \t]+\S|-(?:[ \t]|$)|[\]}]|#)/

/** True when every line can be YAML and the first real line is a key. */
export const looksLikeYaml = (lines: readonly string[]): boolean => {
  const filled = lines.filter(line => line.trim())
  const first = filled.find(line => !line.startsWith('#'))
  return Boolean(first && YAML_KEY.test(first))
    && (YAML_KEY.test(filled[0]!) || filled.every(line => YAML_KEY.test(line) || YAML_CONTINUATION.test(line)))
}

/** Separate a leading YAML block. A leading `---` followed by a heading or prose is a slide break, not YAML. */
export const splitFrontmatter = (lines: readonly string[]): { yaml: string[]; bodyStart: number } => {
  if (!/^---\s*$/.test(lines[0] ?? '')) return { yaml: [], bodyStart: 0 }
  const close = lines.findIndex((line, index) => index > 0 && /^---\s*$/.test(line))
  const yaml = close > 0 ? lines.slice(1, close) : []
  return looksLikeYaml(yaml) ? { yaml, bodyStart: close + 1 } : { yaml: [], bodyStart: 0 }
}

/** Replace `{{name}}` outside fenced code. Unknown names stay as written. */
export const interpolateVariables = (markdown: string, variables?: Record<string, string | number>): string => {
  if (!variables || Object.keys(variables).length === 0) return markdown
  const inFence = createFenceTracker()
  return splitLines(markdown).map(line => inFence(line) ? line : line.replace(/\{\{\s*([^{}\r\n]+?)\s*\}\}/g, (full, key: string) =>
    Object.prototype.hasOwnProperty.call(variables, key.trim()) && variables[key.trim()] !== undefined ? String(variables[key.trim()]) : full)).join('\n')
}

type YamlValue = string | string[] | Record<string, string>
const scalar = (value: string): string => {
  const text = value.trim()
  const quoted = /^(["'])([\s\S]*)\1(?:\s+#.*)?$/.exec(text)
  return quoted ? quoted[2]! : text.replace(/(^|\s)#.*$/, '').trim()
}

/** Read the flat keys, lists and one-level maps that slide settings use. Anything deeper is ignored. */
export const readFlatYaml = (lines: readonly string[]): Record<string, YamlValue> => {
  const result: Record<string, YamlValue> = {}
  let key = ''
  for (const line of lines) {
    const top = /^([A-Za-z_][\w.-]*)[ \t]*:[ \t]*(.*)$/.exec(line)
    if (top) {
      key = top[1]!
      const list = /^\[(.*)\]\s*(?:#.*)?$/.exec(top[2]!.trim())
      result[key] = list ? list[1]!.split(',').map(scalar).filter(Boolean) : scalar(top[2]!)
      continue
    }
    const item = /^\s*-\s+(.+)$/.exec(line)
    const child = /^\s+([A-Za-z_][\w.-]*)[ \t]*:[ \t]*(.*)$/.exec(line)
    const current = result[key]
    if (!key || (!item && !child) || (typeof current === 'string' && current)) continue
    if (item) result[key] = [...(Array.isArray(current) ? current : []), scalar(item[1]!)]
    else if (child && !Array.isArray(current)) result[key] = { ...(typeof current === 'object' ? current : {}), [child[1]!]: scalar(child[2]!) }
  }
  return result
}
