import { headingAnchorId } from './slugify.js'

export const MARKDOWN_WIKI_HREF_PREFIX = '#md-wiki:'

export type ParsedWikiLink = {
  raw: string
  docKey: string | null
  anchorId: string | null
  label: string
}

/** Letters and digits of any script, so names outside ASCII keep a usable key. */
export const normalizeLooseKey = (value: string): string =>
  String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '')

export const buildMarkdownWikiHref = (docKey: string, anchorId?: string | null): string => {
  const doc = String(docKey || '').trim()
  const anchor = typeof anchorId === 'string' ? anchorId.trim() : ''
  const encodedDoc = encodeURIComponent(doc)
  const encodedAnchor = anchor ? encodeURIComponent(anchor) : ''
  return `${MARKDOWN_WIKI_HREF_PREFIX}${encodedDoc}${encodedAnchor ? `~${encodedAnchor}` : ''}`
}

/** Percent-encodes other scripts as a Markdown parser does. Malformed text passes through. */
export const encodeMarkdownHref = (href: string): string =>
  href.replace(/[^\x00-\x7F\p{Cs}]+/gu, encodeURIComponent)

/** Same-page href as a Markdown parser emits it. */
export const buildMarkdownSectionHref = (anchorId: string): string =>
  `#${encodeMarkdownHref(anchorId)}`

/** Anchor id named by a `#…` href, whether or not a parser has percent-encoded it. */
export const parseMarkdownSectionHref = (href: string): string => {
  const anchorId = String(href || '').replace(/^#/, '')
  try {
    return decodeURIComponent(anchorId)
  } catch {
    return anchorId
  }
}

export const parseMarkdownWikiHref = (
  href: string,
): { docKey: string; anchorId: string | null } | null => {
  const raw = String(href || '')
  if (!raw.startsWith(MARKDOWN_WIKI_HREF_PREFIX)) return null
  const body = raw.slice(MARKDOWN_WIKI_HREF_PREFIX.length)
  const [docPartRaw, anchorPartRaw] = body.split('~', 2)
  const docPart = String(docPartRaw || '')
  if (!docPart) return null
  try {
    const docKey = decodeURIComponent(docPart)
    const anchorId = anchorPartRaw ? decodeURIComponent(anchorPartRaw) : null
    return { docKey, anchorId: anchorId && anchorId.trim() ? anchorId.trim() : null }
  } catch {
    return null
  }
}

export const parseWikiLinkInner = (inner: string): ParsedWikiLink => {
  const rawInner = String(inner || '')
  const [targetRaw, labelRaw] = rawInner.split('|', 2)
  const target = String(targetRaw || '').trim()
  const labelOverride = typeof labelRaw === 'string' ? labelRaw.trim() : ''

  if (!target) {
    return { raw: rawInner, docKey: null, anchorId: null, label: labelOverride || rawInner }
  }

  if (target.startsWith('#^')) {
    const id = target.slice(2).trim()
    const anchorId = id ? `^${id}` : null
    return {
      raw: rawInner,
      docKey: null,
      anchorId,
      label: labelOverride || (anchorId || rawInner),
    }
  }

  if (target.startsWith('#')) {
    const heading = target.slice(1).trim()
    const anchorId = heading ? headingAnchorId(heading) : null
    return {
      raw: rawInner,
      docKey: null,
      anchorId,
      label: labelOverride || (heading || rawInner),
    }
  }

  const hashIndex = target.indexOf('#')
  const docKey = (hashIndex >= 0 ? target.slice(0, hashIndex) : target).trim()
  const frag = hashIndex >= 0 ? target.slice(hashIndex + 1).trim() : ''

  let anchorId: string | null = null
  if (frag) {
    if (frag.startsWith('^')) {
      const id = frag.slice(1).trim()
      anchorId = id ? `^${id}` : null
    } else {
      anchorId = headingAnchorId(frag)
    }
  }

  const label =
    labelOverride ||
    (frag
      ? frag.startsWith('^')
        ? frag
        : frag
      : docKey)

  return {
    raw: rawInner,
    docKey: docKey || null,
    anchorId,
    label: label || rawInner,
  }
}

export const extractWikiLinksFromMarkdown = (markdownText: string): ParsedWikiLink[] => {
  const lines = String(markdownText || '').split(/\r?\n/g)
  const out: ParsedWikiLink[] = []

  let inFence = false
  let fenceMarker = ''

  const fenceRe = /^\s*(```+|~~~+)\s*/
  const wikiRe = /\[\[([^\]\r\n]+)\]\]/g

  for (const line of lines) {
    const fenceMatch = line.match(fenceRe)
    if (fenceMatch) {
      const marker = String(fenceMatch[1] || '')
      if (!inFence) {
        inFence = true
        fenceMarker = marker
      } else if (marker.startsWith(fenceMarker)) {
        inFence = false
        fenceMarker = ''
      }
      continue
    }
    if (inFence) continue

    wikiRe.lastIndex = 0
    for (;;) {
      const m = wikiRe.exec(line)
      if (!m) break
      const matchText = String(m[0] || '')
      const inner = String(m[1] || '')

      const prefix = line.slice(0, m.index)
      const backtickCount = (prefix.match(/`/g) || []).length
      if (backtickCount % 2 === 1) {
        continue
      }
      const parsed = parseWikiLinkInner(inner)
      out.push({ ...parsed, raw: matchText })
    }
  }

  return out
}

export const replaceWikiLinksInMarkdown = (markdownText: string): string => {
  const lines = String(markdownText || '').split(/\r?\n/g)
  const out: string[] = []

  let inFence = false
  let fenceMarker = ''

  const fenceRe = /^\s*(```+|~~~+)\s*/
  const wikiRe = /\[\[([^\]\r\n]+)\]\]/g

  for (const line of lines) {
    const fenceMatch = line.match(fenceRe)
    if (fenceMatch) {
      const marker = String(fenceMatch[1] || '')
      if (!inFence) {
        inFence = true
        fenceMarker = marker
      } else if (marker.startsWith(fenceMarker)) {
        inFence = false
        fenceMarker = ''
      }
      out.push(line)
      continue
    }
    if (inFence) {
      out.push(line)
      continue
    }

    let next = ''
    let lastIndex = 0
    wikiRe.lastIndex = 0
    for (;;) {
      const m = wikiRe.exec(line)
      if (!m) break
      const matchText = String(m[0] || '')
      const inner = String(m[1] || '')

      const prefix = line.slice(0, m.index)
      const backtickCount = (prefix.match(/`/g) || []).length
      if (backtickCount % 2 === 1) {
        continue
      }

      const parsed = parseWikiLinkInner(inner)
      const label = parsed.label.replace(/\]/g, '')
      const href = (() => {
        if (parsed.docKey) {
          return buildMarkdownWikiHref(parsed.docKey, parsed.anchorId)
        }
        if (parsed.anchorId) {
          return buildMarkdownSectionHref(parsed.anchorId)
        }
        const docKey = String(inner || '').trim()
        if (!docKey) return '#'
        return buildMarkdownWikiHref(docKey, null)
      })()

      next += line.slice(lastIndex, m.index)
      next += `[${label}](${href})`
      lastIndex = m.index + matchText.length
    }
    next += line.slice(lastIndex)
    out.push(next)
  }

  return out.join('\n')
}

const RENDERED_WIKI_LINK_RE = /\[((?:[^[\]\\]|\\.)*)\]\((#md-wiki:[^)\s]+)\)/g

const AUTHORED_LINK_TARGET_RE = /\]\([^)\r\n]*[^\x00-\x7F][^)\r\n]*\)/g

/**
 * Undoes what rendering does to links, for text serialized from a rendered surface: wikilinks
 * become Markdown links and other scripts are percent-encoded. Links still present in
 * `sourceText` return byte for byte; relabelled wikilinks keep their target.
 */
export const restoreMarkdownLinkSource = (markdownText: string, sourceText: string): string => {
  let out = String(markdownText || '')
  if (!out.includes('](')) return out
  for (const { raw } of extractWikiLinksFromMarkdown(sourceText)) {
    const rendered = replaceWikiLinksInMarkdown(raw)
    if (!sourceText.includes(rendered)) out = out.split(rendered).join(raw)
  }
  for (const target of sourceText.match(AUTHORED_LINK_TARGET_RE) || []) {
    out = out.split(encodeMarkdownHref(target)).join(target)
  }
  return out.replace(RENDERED_WIKI_LINK_RE, (rendered: string, label: string, href: string) => {
    const target = parseMarkdownWikiHref(href)
    if (!target) return rendered
    if (!target.anchorId) return label === target.docKey ? `[[${label}]]` : `[[${target.docKey}|${label}]]`
    if (label === target.anchorId || headingAnchorId(label) === target.anchorId) return `[[${target.docKey}#${label}]]`
    return `[[${target.docKey}#${target.anchorId}|${label}]]`
  })
}

export const injectMarkdownBlockAnchorIds = (markdownText: string): string => {
  const lines = String(markdownText || '').split(/\r?\n/g)
  const out: string[] = []

  let inFence = false
  let fenceMarker = ''

  const fenceRe = /^\s*(```+|~~~+)\s*/
  const blockIdRe = /^(.*?)(\s+)\^([A-Za-z0-9][A-Za-z0-9_-]*)\s*$/

  for (const line of lines) {
    const fenceMatch = line.match(fenceRe)
    if (fenceMatch) {
      const marker = String(fenceMatch[1] || '')
      if (!inFence) {
        inFence = true
        fenceMarker = marker
      } else if (marker.startsWith(fenceMarker)) {
        inFence = false
        fenceMarker = ''
      }
      out.push(line)
      continue
    }
    if (inFence) {
      out.push(line)
      continue
    }
    const m = line.match(blockIdRe)
    if (!m) {
      out.push(line)
      continue
    }
    const base = String(m[1] || '')
    const whitespace = String(m[2] || ' ')
    const idBody = String(m[3] || '')
    const anchorId = idBody ? `^${idBody}` : ''
    if (!anchorId) {
      out.push(line)
      continue
    }
    out.push(`${base}${whitespace}<a id="${anchorId}"></a>`)
  }

  return out.join('\n')
}

export const normalizeMarkdownWikiLinksAndBlockIds = (markdownText: string): string => {
  const injected = injectMarkdownBlockAnchorIds(markdownText)
  return replaceWikiLinksInMarkdown(injected)
}
