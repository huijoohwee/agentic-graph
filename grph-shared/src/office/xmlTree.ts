/** A small XML tree that writes back what it read, so parts of a file nobody edits stay as they were. */
export type XmlElement = { kind: 'element'; name: string; attributes: Array<[string, string]>; children: XmlNode[] }
export type XmlText = { kind: 'text'; text: string }
/** Comments, processing instructions and CDATA, kept as written. */
export type XmlRaw = { kind: 'raw'; text: string }
export type XmlNode = XmlElement | XmlText | XmlRaw
export type XmlDocument = { before: string; root: XmlElement; after: string }

const MAX_DEPTH = 256
const TAG = /<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
const fail = (message: string): never => { throw new Error(`Invalid XML: ${message}`) }

const decode = (value: string): string => value.includes('&')
  ? value.replace(/&(?:(lt|gt|quot|apos|amp)|#(\d+)|#x([\da-f]+));/gi, (full, name?: string, decimal?: string, hex?: string) => {
    if (name) return ENTITIES[name] ?? full
    const code = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hex!, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'
  }) : value
const encodeText = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;')
const encodeAttribute = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/[\t\n\r]/g, character => `&#x${character.charCodeAt(0).toString(16).toUpperCase()};`)

export const parseXml = (source: string): XmlDocument => {
  // XML reads every line ending as a line feed. A carriage return that is content is written as a reference.
  const text = (source.charCodeAt(0) === 0xfeff ? source.slice(1) : source).replace(/\r\n?/g, '\n')
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(text)) fail('document type declarations are not allowed.')
  const stack: XmlElement[] = []
  let root: XmlElement | null = null, before = '', after = '', at = 0
  const put = (node: XmlNode, raw: string): void => {
    const parent = stack[stack.length - 1]
    if (parent) parent.children.push(node)
    else if (!root) before += raw
    else after += raw
  }
  while (at < text.length) {
    const open = text.indexOf('<', at), end = open < 0 ? text.length : open
    if (end > at) {
      const raw = text.slice(at, end)
      if (stack.length === 0 && raw.trim()) fail('text outside the root element.')
      put({ kind: 'text', text: decode(raw) }, raw)
    }
    if (open < 0) break
    const closing = text.startsWith('<!--', open) ? '-->' : text.startsWith('<![CDATA[', open) ? ']]>' : text.startsWith('<?', open) ? '?>' : ''
    if (closing) {
      const stop = text.indexOf(closing, open)
      if (stop < 0) fail('an unclosed section.')
      at = stop + closing.length
      put({ kind: 'raw', text: text.slice(open, at) }, text.slice(open, at))
      continue
    }
    if (text[open + 1] === '/') {
      const stop = text.indexOf('>', open), name = text.slice(open + 2, stop).trim()
      if (stop < 0 || stack.pop()?.name !== name) fail(`unexpected </${name}>.`)
      at = stop + 1
      continue
    }
    TAG.lastIndex = open
    const tag = TAG.exec(text) ?? fail(`a broken tag at character ${open}.`)
    const element: XmlElement = { kind: 'element', name: tag[1]!, children: [],
      attributes: [...tag[2]!.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, double, single]) => [name!, decode(double ?? single ?? '')]) }
    if (stack.length === 0) { if (root) fail('more than one root element.'); root = element }
    else stack[stack.length - 1]!.children.push(element)
    if (!tag[3]) stack.push(element)
    if (stack.length > MAX_DEPTH) fail('the content is nested too deeply.')
    at = TAG.lastIndex
  }
  if (!root || stack.length > 0) fail('the file ends too early.')
  return { before, root: root!, after }
}

const write = (node: XmlNode, out: string[]): void => {
  if (node.kind !== 'element') { out.push(node.kind === 'text' ? encodeText(node.text) : node.text); return }
  out.push(`<${node.name}${node.attributes.map(([name, value]) => ` ${name}="${encodeAttribute(value)}"`).join('')}`)
  if (node.children.length === 0) { out.push('/>'); return }
  out.push('>')
  for (const child of node.children) write(child, out)
  out.push(`</${node.name}>`)
}
export const serializeXml = (document: XmlDocument): string => {
  const out: string[] = [document.before]
  write(document.root, out)
  out.push(document.after)
  return out.join('')
}
export const serializeNode = (node: XmlNode): string => { const out: string[] = []; write(node, out); return out.join('') }

/** Parse XML that has several top-level elements. */
export const parseFragment = (xml: string): XmlElement[] => parseXml(`<f>${xml}</f>`).root.children.filter(isElement)

export const isElement = (node: XmlNode | undefined): node is XmlElement => node?.kind === 'element'
export const elements = (parent: XmlElement | undefined, name?: string): XmlElement[] =>
  (parent?.children ?? []).filter((node): node is XmlElement => isElement(node) && (!name || node.name === name))
export const first = (parent: XmlElement | undefined, ...path: string[]): XmlElement | undefined => {
  let current = parent
  for (const name of path) current = current?.children.find((node): node is XmlElement => isElement(node) && node.name === name)
  return current
}
export const attribute = (element: XmlElement | undefined, name: string): string | undefined => element?.attributes.find(([key]) => key === name)?.[1]
export const setAttribute = (element: XmlElement, name: string, value: string): void => {
  const existing = element.attributes.find(([key]) => key === name)
  if (existing) existing[1] = value
  else element.attributes.push([name, value])
}
export const textOf = (element: XmlElement | undefined): string =>
  (element?.children ?? []).map(node => node.kind === 'text' ? node.text : node.kind === 'element' ? textOf(node) : '').join('')

/** Every element below `parent` with one of these names, in document order. */
export const descendants = (parent: XmlElement | undefined, ...names: string[]): XmlElement[] => {
  const found: XmlElement[] = [], visit = (element: XmlElement): void => {
    for (const node of element.children) if (isElement(node)) { if (names.includes(node.name)) found.push(node); visit(node) }
  }
  if (parent) visit(parent)
  return found
}

/** Put `child` where the file format expects it, replacing one of the same name. */
export const putOrdered = (parent: XmlElement, child: XmlElement, order: readonly string[], replace = true): XmlElement => {
  const same = replace ? parent.children.findIndex(node => isElement(node) && node.name === child.name) : -1
  if (same >= 0) { parent.children[same] = child; return child }
  const rank = order.indexOf(child.name)
  const at = parent.children.findIndex(node => isElement(node) && order.indexOf(node.name) > rank)
  parent.children.splice(at < 0 ? parent.children.length : at, 0, child)
  return child
}
export const removeNamed = (parent: XmlElement, name: string): void => {
  parent.children = parent.children.filter(node => !isElement(node) || node.name !== name)
}
