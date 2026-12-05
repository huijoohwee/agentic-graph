import DOMPurify from 'dompurify'

type PurifierInstance = { sanitize: (source: string, config?: Record<string, unknown>) => string; isSupported?: boolean }

const purifierByWindow = new WeakMap<object, PurifierInstance>()

const FORBIDDEN_IFRAME_TAGS = [
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'meta', 'portal',
]

function resolveWindowPurifier(win: Window & typeof globalThis): PurifierInstance | null {
  const existing = purifierByWindow.get(win)
  if (existing) return existing
  const candidate = typeof DOMPurify === 'function'
    ? (DOMPurify as unknown as (root: Window) => PurifierInstance)(win)
    : (DOMPurify as unknown as PurifierInstance)
  if (!candidate || typeof candidate.sanitize !== 'function' || candidate.isSupported === false) return null
  purifierByWindow.set(win, candidate)
  return candidate
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#([0-9]+);?/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&(tab|newline|colon);/gi, (_, name) => {
      const lower = String(name).toLowerCase()
      if (lower === 'colon') return ':'
      return ' '
    })
}

function scrubDangerousSchemesInMarkup(html: string): string {
  return html.replace(
    /(\b(?:href|src|xlink:href|action|formaction|poster|background)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
    (full, prefix: string, dq?: string, sq?: string, bare?: string) => {
      const rawVal = dq ?? sq ?? bare ?? ''
      const decoded = decodeHtmlEntities(rawVal).replace(/[\u0000-\u0020]+/g, '').toLowerCase()
      if (
        decoded.startsWith('javascript:') ||
        decoded.startsWith('vbscript:') ||
        decoded.startsWith('data:text/html') ||
        decoded.startsWith('data:image/svg')
      ) {
        return `${prefix}""`
      }
      return full
    },
  )
}

function sanitizeWithoutDom(input: string): string {
  let out = input
  for (let pass = 0; pass < 3; pass += 1) {
    out = out
      .replace(/<\s*(?:script|iframe|frame|frameset|object|embed|applet)\b[\s\S]*?(?:<\/\s*(?:script|iframe|frame|frameset|object|embed|applet)[^>]*>|$)/gi, '')
      .replace(/<\s*\/?\s*(?:script|iframe|frame|frameset|object|embed|applet|base|meta|portal)\b[^>]*>/gi, '')
      .replace(/\s(?:on[a-z0-9_-]+|srcdoc|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']*)/gi, '')
    out = scrubDangerousSchemesInMarkup(out)
  }
  return out.trim()
}

export function sanitizeIframeSrcdoc(rawSrcDoc: string): string {
  const input = String(rawSrcDoc || '')
  if (!input.trim()) return ''
  if (typeof window !== 'undefined' && window.document) {
    const purifier = resolveWindowPurifier(window as Window & typeof globalThis)
    if (purifier) {
      const wholeDoc = /<\s*(?:!doctype|html)\b/i.test(input)
      const purified = String(purifier.sanitize(input, {
        WHOLE_DOCUMENT: wholeDoc,
        FORBID_TAGS: FORBIDDEN_IFRAME_TAGS,
        FORBID_ATTR: ['srcdoc', 'formaction'],
      }) || '')
      return scrubDangerousSchemesInMarkup(purified).trim()
    }
  }
  return sanitizeWithoutDom(input)
}
