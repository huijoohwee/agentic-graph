import DOMPurify from 'dompurify'
import { LRUCache } from '@/lib/cache/LRUCache'
import { hashText } from '@/features/parsers/hash'
import { renderMermaidWithRuntime } from '@/lib/mermaid/mermaidRuntime'
import { normalizeMermaidCodeForRuntime } from 'grph-shared/markdown/mermaidInput'

type MermaidTheme = 'light' | 'dark'
type MermaidSvgProfile = 'default' | 'plain'
type PurifierInstance = { sanitize: (source: string, config?: Record<string, unknown>) => string; isSupported?: boolean }

type MermaidRenderResult = {
  svg: string
}

export type MermaidSvgPostprocessResult = {
  svg: string
  error: string | null
}

const cache = new LRUCache<string, Promise<MermaidRenderResult>>(64)
const purifierByWindow = new WeakMap<object, PurifierInstance>()

const FORBIDDEN_SVG_DESCENDANT_TAGS = [
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'meta', 'link', 'base', 'form', 'input', 'button', 'select', 'textarea',
  'video', 'audio', 'source', 'track', 'portal', 'template', 'math',
  'set', 'animate', 'animateMotion', 'animateTransform',
]
const ALLOWED_FOREIGN_OBJECT_HTML_TAGS = [
  'foreignObject', 'div', 'span', 'p', 'br', 'b', 'i', 'strong', 'em', 'code', 'ul', 'ol', 'li', 'style',
]
const SAFE_IMAGE_HREF_RE = /^(?:https?:\/\/|\/(?!\/)|\.{1,2}\/|blob:|data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=\s]+$)/i

const resolveWindowPurifier = (win: Window & typeof globalThis): PurifierInstance | null => {
  const existing = purifierByWindow.get(win)
  if (existing) return existing
  const candidate = typeof DOMPurify === 'function'
    ? (DOMPurify as unknown as (root: Window) => PurifierInstance)(win)
    : (DOMPurify as unknown as PurifierInstance)
  if (!candidate || typeof candidate.sanitize !== 'function' || candidate.isSupported === false) return null
  purifierByWindow.set(win, candidate)
  return candidate
}

const normalizeSvg = (raw: string): string => {
  const s = String(raw || '')
  if (!s.trim()) return ''
  return s
    .replace(/^\s*<\?xml[^>]*>\s*/i, '')
    .replace(/^\s*<!doctype[^>]*>\s*/i, '')
    .trim()
}

const hasXmlParserError = (doc: Document): boolean => {
  if (doc.querySelector('parsererror')) return true
  const rootTag = doc.documentElement?.nodeName?.toLowerCase() || ''
  return rootTag !== 'svg'
}

const scrubSanitizedSvgDom = (root: Element): void => {
  const forbiddenSet = new Set(FORBIDDEN_SVG_DESCENDANT_TAGS.map(t => t.toLowerCase()))
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    const tag = el.tagName.toLowerCase()
    if (tag !== 'svg' && forbiddenSet.has(tag)) {
      el.remove()
      continue
    }
    if (tag === 'style') {
      const css = String(el.textContent || '')
        .replace(/@import\b[^;]*;?/gi, '')
        .replace(/url\s*\(\s*['"]?\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^)]*\)/gi, 'none')
        .replace(/expression\s*\([^)]*\)/gi, 'none')
      el.textContent = css
    }
    for (const attrName of [...el.getAttributeNames()]) {
      const lower = attrName.toLowerCase()
      const val = String(el.getAttribute(attrName) || '').trim()
      const compactVal = val.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
      if (lower.startsWith('on') || lower === 'srcdoc') {
        el.removeAttribute(attrName)
        continue
      }
      if (
        compactVal.startsWith('javascript:') ||
        compactVal.startsWith('vbscript:') ||
        compactVal.startsWith('data:text/html') ||
        compactVal.startsWith('data:image/svg')
      ) {
        el.removeAttribute(attrName)
        continue
      }
      if (lower === 'style' && /(?:javascript\s*:|vbscript\s*:|expression\s*\(|@import\b)/i.test(val)) {
        el.removeAttribute(attrName)
      }
    }
    if (tag === 'a') {
      const href = String(el.getAttribute('href') || el.getAttribute('xlink:href') || '').trim()
      if (!href.startsWith('#')) {
        el.removeAttribute('href')
        el.removeAttribute('xlink:href')
        el.removeAttribute('target')
        el.removeAttribute('rel')
      }
    } else if (tag === 'use') {
      const href = String(el.getAttribute('href') || el.getAttribute('xlink:href') || '').trim()
      if (href && !href.startsWith('#')) {
        el.removeAttribute('href')
        el.removeAttribute('xlink:href')
      }
    } else if (tag === 'image' || tag === 'img' || tag === 'feimage') {
      for (const attr of ['href', 'xlink:href', 'src']) {
        const href = String(el.getAttribute(attr) || '').trim()
        if (href && !href.startsWith('#') && !SAFE_IMAGE_HREF_RE.test(href)) {
          el.removeAttribute(attr)
        }
      }
    }
  }
}

export const sanitizeMermaidSvg = (raw: string): string => {
  const input = normalizeSvg(raw)
  if (!input || typeof window === 'undefined' || typeof window.DOMParser !== 'function') return ''
  try {
    const preDoc = new window.DOMParser().parseFromString(input, 'image/svg+xml')
    if (hasXmlParserError(preDoc)) return ''
    const purifier = resolveWindowPurifier(window as Window & typeof globalThis)
    if (!purifier) return ''
    const domResult = purifier.sanitize(input, {
      USE_PROFILES: { svg: true, svgFilters: true, html: true },
      HTML_INTEGRATION_POINTS: { foreignobject: true },
      ADD_TAGS: ALLOWED_FOREIGN_OBJECT_HTML_TAGS,
      ADD_ATTR: [
        'aria-roledescription', 'marker-start', 'marker-mid', 'marker-end',
        'dominant-baseline', 'text-anchor', 'alignment-baseline', 'vector-effect',
        'xmlns', 'xmlns:xlink', 'xlink:href', 'href', 'viewBox', 'preserveAspectRatio',
      ],
      FORBID_TAGS: FORBIDDEN_SVG_DESCENDANT_TAGS,
      FORBID_ATTR: ['srcdoc', 'formaction'],
      ALLOW_DATA_ATTR: true,
      ALLOW_ARIA_ATTR: true,
      RETURN_DOM: true,
    }) as unknown as Element | null
    const root =
      domResult && typeof domResult.querySelector === 'function'
        ? (domResult.nodeName.toLowerCase() === 'svg' ? domResult : domResult.querySelector('svg'))
        : null
    if (!root || root.nodeName.toLowerCase() !== 'svg') return ''
    scrubSanitizedSvgDom(root)
    return root.outerHTML || new window.XMLSerializer().serializeToString(root)
  } catch {
    return ''
  }
}

export const extractMermaidErrorFromSvg = (svg: string): string | null => {
  const raw = String(svg || '')
  if (!raw.trim()) return null
  const hasErrorRole = /aria-roledescription\s*=\s*"error"/i.test(raw)
  const hasErrorTextClass = /class\s*=\s*"[^"]*\berror-text\b[^"]*"/i.test(raw)
  if (!hasErrorRole && !hasErrorTextClass) return null
  const textMatches = Array.from(raw.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi))
  for (let i = 0; i < textMatches.length; i += 1) {
    const message = String(textMatches[i]?.[1] || '').replace(/\s+/g, ' ').trim()
    if (!message) continue
    if (/^mermaid version\s+/i.test(message)) continue
    return message
  }
  return 'Mermaid syntax error'
}

export const postprocessMermaidSvg = (raw: string): MermaidSvgPostprocessResult => {
  const svg = sanitizeMermaidSvg(raw)
  return {
    svg,
    error: extractMermaidErrorFromSvg(svg),
  }
}

const renderMermaidSvgCachedWithProfile = async (args: {
  code: string
  theme: MermaidTheme
  profile: MermaidSvgProfile
}): Promise<MermaidRenderResult> => {
  const trimmed = String(args.code || '').trim()
  if (!trimmed) return { svg: '' }
  const code = normalizeMermaidCodeForRuntime(trimmed)
  if (!code.trim()) return { svg: '' }
  const theme = args.theme === 'dark' ? 'dark' : 'light'
  const profile = args.profile
  const key = `${profile}|${theme}|${hashText(code)}`
  const cached = cache.get(key)
  if (cached) return cached

  const promise = (async (): Promise<MermaidRenderResult> => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return { svg: '' }
    }
    const baseConfig = {
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'default',
    } as const
    const out = await renderMermaidWithRuntime({
      renderId: `kg-mermaid-${hashText(`${profile}|${theme}|${code}`).slice(0, 16)}`,
      code,
      config: profile === 'plain'
        ? {
        ...baseConfig,
        flowchart: {
          htmlLabels: false,
        },
      }
        : baseConfig,
      initStrategy: profile === 'plain' ? 'standard' : 'auto',
    })
    const processed = postprocessMermaidSvg(out.svg)
    return { svg: processed.svg }
  })()

  cache.set(key, promise)
  try {
    return await promise
  } catch {
    cache.delete(key)
    return { svg: '' }
  }
}

export async function renderMermaidSvgCached(args: {
  code: string
  theme: MermaidTheme
}): Promise<MermaidRenderResult> {
  return renderMermaidSvgCachedWithProfile({ ...args, profile: 'default' })
}

export async function renderPlainMermaidSvgCached(args: {
  code: string
  theme: MermaidTheme
}): Promise<MermaidRenderResult> {
  return renderMermaidSvgCachedWithProfile({ ...args, profile: 'plain' })
}
