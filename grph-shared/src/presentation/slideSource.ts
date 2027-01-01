import { findCodeSpans, inlineText, parseInlineRuns } from '../markdown/inlineRuns.js'
import { createFenceTracker, looksLikeYaml, splitFrontmatter, splitLines } from '../markdown/markdownLines.js'
import { parseMarkdownCommentMarker } from '../markdown/markdownCommentMarker.js'

export type SlideComment = { id: string; author: string; text: string; resolved: boolean; date?: string }

export type SlideSource = {
  index: number
  /** First and last source line, counted from 1, settings block included. */
  startLine: number
  endLine: number
  /** The slide's own YAML, without fences. */
  settings: string
  /** Visible Markdown. Hidden lines are blanked, so line N here is source line startLine + N. */
  text: string
  notes: string
  comments: SlideComment[]
  /** Highest click step used on the slide; 0 when nothing is stepped. */
  clickSteps: number
  /** Syntax that no longer has an effect, for the author to replace. */
  retired: string[]
}

export type SlideSourceDeck = {
  frontmatter: string
  slides: SlideSource[]
  /** Link and footnote definitions, which belong to the whole document. */
  definitions: Record<string, string>
  unplacedComments: SlideComment[]
}

export type SplitSlideSourceOptions = {
  /** Line index where the body starts, when the caller has already read the front matter. */
  bodyStart?: number
  /** Without any `---`, start a slide at each `#` or `##`. On by default. */
  headingSlides?: boolean
}

const PRESENTATIONAL_KEYS = ['layout', 'transition', 'advance', 'hidden', 'background', 'backgroundSize', 'backgroundPosition', 'class', 'theme', 'frame', 'framePadding',
  'fragments', 'fragmentEnabled', 'fragmentSteps', 'fragmentStepCount', 'fragmentTags', 'fragmentClassNames', 'mermaidConfig', 'mermaidTheme', 'mermaidThemeVariables']
const SETTING_KEYS = new Set([...PRESENTATIONAL_KEYS, 'authors', 'meeting', 'date', 'venue', 'institution', 'url'])
const isBreak = (line: string): boolean => line.trim() === '---'
const isBlank = (line: string): boolean => !line.trim()

/** Settings between two breaks: every key is a known slide setting and at least one changes the look. */
export const isSettingsBlock = (lines: readonly string[]): boolean => {
  if (!looksLikeYaml(lines)) return false
  const keys = lines.flatMap(line => /^([A-Za-z_][\w.-]*)[ \t]*:/.exec(line)?.[1] ?? [])
  return keys.every(key => SETTING_KEYS.has(key)) && keys.some(key => PRESENTATIONAL_KEYS.includes(key))
}

/** Lines `start` up to `end` of one slide, and the lines of its settings when it has some. */
export type SlideRange = { start: number; end: number; settings: [number, number] | null }

const findRanges = (lines: readonly string[], hidden: readonly boolean[], bodyStart: number, headingSlides: boolean): SlideRange[] => {
  const breaks: number[] = []
  for (let index = bodyStart; index < lines.length; index += 1) if (!hidden[index] && isBreak(lines[index]!)) breaks.push(index)
  if (breaks.length === 0) {
    const starts = headingSlides
      ? lines.flatMap((line, index) => index >= bodyStart && !hidden[index] && /^ {0,3}#{1,2}\s+\S/.test(line) ? [index] : [])
      : []
    if (starts.length > 0 && !lines.slice(bodyStart, starts[0]).every(isBlank)) starts.unshift(bodyStart)
    if (starts.length === 0) return [{ start: bodyStart, end: lines.length, settings: null }]
    return starts.map((start, index) => ({ start, end: starts[index + 1] ?? lines.length, settings: null }))
  }
  const ranges: SlideRange[] = []
  const edges = [bodyStart - 1, ...breaks, lines.length]
  for (let index = 0; index < edges.length - 1; index += 1) {
    const start = edges[index]! + 1, end = edges[index + 1]!
    const block = lines.slice(start, end)
    const closed = index + 2 < edges.length
    // `---` directly under `---` opens an explicit YAML block, which may hold any key.
    const explicit = closed && index > 0 && edges[index]! === edges[index - 1]! + 1 && looksLikeYaml(block)
    if (closed && (explicit || isSettingsBlock(block))) {
      if (explicit) ranges.pop()
      ranges.push({ start: explicit ? start - 1 : start, end: edges[index + 2]!, settings: [start, end] })
      index += 1
      continue
    }
    ranges.push({ start, end, settings: null })
  }
  return ranges
}

/** Find the next comment opener that is not shown as inline code. */
const findCommentOpen = (line: string, from = 0): number => {
  let open = line.indexOf('<!--', from)
  if (open < 0) return -1
  const spans = findCodeSpans(line)
  while (open >= 0 && spans.some(({ start, end }) => open >= start && open < end)) open = line.indexOf('<!--', open + 4)
  return open
}

/** Mark lines inside code fences and multi-line comments, where `---` and `#` mean nothing. */
export const findHiddenLines = (lines: readonly string[], bodyStart: number): boolean[] => {
  const hidden = lines.map(() => false)
  const inFence = createFenceTracker()
  for (let index = bodyStart; index < lines.length; index += 1) {
    if (inFence(lines[index]!)) {
      hidden[index] = true
      continue
    }
    let open = findCommentOpen(lines[index]!)
    while (open >= 0 && lines[index]!.indexOf('-->', open) >= 0) open = findCommentOpen(lines[index]!, lines[index]!.indexOf('-->', open) + 3)
    if (open < 0) continue
    const close = lines.findIndex((line, at) => at > index && line.includes('-->'))
    if (close < 0) continue
    hidden.fill(true, index + 1, close + 1)
    index = close
  }
  return hidden
}

/** The first heading outside code, up to the given level, as plain text. */
export const findSlideHeading = (text: string, maxLevel = 6): string => {
  const inFence = createFenceTracker()
  for (const line of splitLines(text)) {
    const heading = inFence(line) ? null : /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading && heading[1]!.length <= maxLevel) return inlineText(parseInlineRuns(heading[2]!, { html: 'strip' })).trim()
  }
  return ''
}

/** Find the `::right::` line that starts the second column, ignoring code. Returns -1 without one. */
export const findColumnBreak = (lines: readonly string[]): number => {
  const inFence = createFenceTracker()
  return lines.findIndex(line => !inFence(line) && line.trim() === '::right::')
}

const MACHINE = /^[\w.-]+(?::[\w.-]+)+$/
const SPOKEN = /^<!--\s*(?:speaker[- ])?notes\s*:/i
const DIRECTIVE = /^(?:(?:slide-)?layout\s*:|column$|_\w+\s*:)/i
const DEFINITION = /^ {0,3}\[(\^?[^\]]+)\]:\s+(.+)$/

const isNote = (raw: string): boolean => {
  const marker = parseMarkdownCommentMarker(raw)
  return SPOKEN.test(raw) || marker.kind === 'plain-comment' && marker.text !== '' && !marker.text.startsWith('/') && !DIRECTIVE.test(marker.text)
}
/** Take the speaker notes out of a slide's lines: comments on lines of their own, and the retired `Notes:` form. */
export const withoutNotes = (lines: readonly string[]): string[] => {
  const inFence = createFenceTracker(), out: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (inFence(line)) { out.push(line); continue }
    if (/^\s*(?:speaker\s+notes?|notes)\s*:\s+\S/i.test(line)) continue
    if (/^\s*<!--/.test(line)) {
      let end = index
      while (end < lines.length - 1 && !lines[end]!.includes('-->')) end += 1
      if (/-->\s*$/.test(lines[end]!) && isNote(lines.slice(index, end + 1).join('\n').trim())) { index = end; continue }
    }
    out.push(line)
  }
  return out
}

type SlideParts = { lines: string[]; notes: string[]; comments: SlideComment[]; anchors: string[]; retired: string[] }

const readSlide = (lines: string[], state: { appendix: boolean; definitions: Record<string, string> }): SlideParts => {
  const notes: string[] = [], comments: SlideComment[] = [], retired: string[] = [], anchors: string[] = []
  const classify = (raw: string): void => {
    const marker = parseMarkdownCommentMarker(raw)
    if (marker.kind === 'appendix-open' || marker.kind === 'appendix-close') state.appendix = marker.kind === 'appendix-open'
    else if (marker.kind === 'review-comment') comments.push({ id: marker.id, author: marker.author, text: marker.text, resolved: marker.resolved, ...(marker.date ? { date: marker.date } : {}) })
    else if ((marker.kind === 'plain-comment' || SPOKEN.test(raw)) && !state.appendix) {
      // A note that says so may use `|`, which otherwise starts a machine-readable marker.
      const text = marker.kind === 'plain-comment' ? marker.text : raw.slice(4, -3).replace(/\r/g, '').trim()
      // Markers such as `dashboard:generated:start` are for programs, not for a speaker.
      if (!text || text.startsWith('/') || MACHINE.test(text)) return
      if (DIRECTIVE.test(text)) retired.push(`<!-- ${text.split('\n')[0]} -->`)
      else notes.push(text.replace(/^(?:speaker[- ])?notes\s*:\s*/i, '').split('\n').map(line => line.trim()).join('\n').trim())
    }
  }
  const inFence = createFenceTracker()
  const out = lines.slice()
  for (let index = 0; index < out.length; index += 1) {
    let line = out[index]!
    if (inFence(line)) {
      if (state.appendix) out[index] = ''
      continue
    }
    // Comments are never visible. One that starts its line is a note or a marker; one inside a sentence is dropped.
    for (let open = findCommentOpen(line); open >= 0; open = findCommentOpen(line, open)) {
      let end = index, close = line.indexOf('-->', open + 4)
      while (close < 0 && end + 1 < out.length) close = out[end += 1]!.indexOf('-->')
      if (close < 0) break
      const last = end === index ? line : out[end]!, before = line.slice(0, open)
      const raw = end === index ? line.slice(open, close + 3) : [line.slice(open), ...out.slice(index + 1, end), last.slice(0, close + 3)].join('\n')
      if (isBlank(before)) classify(raw)
      out.fill('', index + 1, end + 1)
      line = before + last.slice(close + 3)
    }
    const spoken = /^\s*(?:speaker\s+notes?|notes)\s*:\s+(\S.*)$/i.exec(line)
    const definition = DEFINITION.exec(line)
    const bracket = /^(\s*#{1,6}\s.*?)\s*\[layout\s*:\s*[a-z-]+\]\s*$/i.exec(line)
    if (spoken && !state.appendix) {
      notes.push(spoken[1]!.trim())
      retired.push(line.trim().split(':')[0] + ':')
      line = ''
    } else if (definition) {
      state.definitions[definition[1]!] ??= definition[2]!.trim()
      line = ''
    } else if (bracket) {
      retired.push('[layout: …]')
      line = bracket[1]!
    }
    anchors.push(...[...line.matchAll(/`@comment:([\w.-]+)`/g)].map(match => match[1]!))
    out[index] = state.appendix ? '' : isBlank(line) ? '' : line
  }
  return { lines: out, notes: notes.filter(Boolean), comments, anchors: [...new Set(anchors)], retired: [...new Set(retired)] }
}

const CLICK_TAG = /<(\/?)(v-clicks|v-click|v-mark)\b([^>]*)>|<([a-z][\w-]*)\b([^>]*\bclass\s*=\s*(["'])[^"']*\bfragment\b[^"']*\6[^>]*)>/gi
const readStep = (attributes: string, name: string): number => Number(new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`, 'i').exec(attributes)?.[1] ?? 0)

/** Number click steps once per slide, so two steps in different blocks never share a number. */
const numberClickSteps = (lines: readonly string[]): { lines: string[]; steps: number } => {
  const inFence = createFenceTracker()
  let last = 0, highest = 0, list: { start: number; count: number } | null = null
  const next = (explicit: number): number => {
    last = explicit || last + 1
    highest = Math.max(highest, last)
    return last
  }
  const numbered = lines.map(line => {
    if (inFence(line)) return line
    if (list && /^\s{0,3}(?:[-*+]|\d+[.)])\s+\S/.test(line)) list.count += 1
    return line.replace(CLICK_TAG, (tag: string, closing: string, name: string, attributes: string, element: string, classAttributes: string) => {
      if (element) {
        const explicit = readStep(classAttributes, 'data-fragment-index'), step = next(explicit)
        return explicit ? tag : `<${element} data-fragment-index="${step}"${classAttributes}>`
      }
      const kind = name.toLowerCase()
      if (closing) {
        if (kind === 'v-clicks' && list) {
          last = Math.max(last, list.start + Math.max(1, list.count) - 1)
          highest = Math.max(highest, last)
          list = null
        }
        return tag
      }
      const explicit = readStep(attributes, 'at')
      if (kind === 'v-mark') {
        if (explicit) next(explicit)
        return tag
      }
      const step = next(explicit)
      if (kind === 'v-clicks') list = { start: step, count: 0 }
      return explicit ? tag : `<${name} at="${step}"${attributes}>`
    })
  })
  return { lines: numbered, steps: highest }
}

/**
 * The one slide grammar, shared by the on-screen viewer, PDF, PowerPoint and Google export.
 *
 * - A line that is exactly `---` starts a slide. A document without any starts one at each `#` or `##`.
 * - YAML directly after a break sets that slide's options.
 * - `<!-- … -->` on its own line is a speaker note. Review comments and markers use their existing forms.
 * - A slide with no text, notes or settings is dropped.
 */
export const splitSlideSource = (markdown: string, options: SplitSlideSourceOptions = {}): SlideSourceDeck => {
  const lines = splitLines(markdown)
  const front = splitFrontmatter(lines)
  const bodyStart = options.bodyStart ?? front.bodyStart
  const hidden = findHiddenLines(lines, bodyStart)
  const state = { appendix: false, definitions: {} as Record<string, string> }
  const comments = new Map<string, SlideComment>()
  const read = findRanges(lines, hidden, bodyStart, options.headingSlides ?? true).map(range => {
    const source = lines.slice(range.start, range.end)
    if (range.settings) source.fill('', 0, range.settings[1] - range.start + 1)
    const parts = readSlide(source, state)
    for (const comment of parts.comments) comments.set(comment.id, comment)
    return { range, parts, settings: range.settings ? lines.slice(...range.settings).join('\n').trim() : '' }
  })
  const placed = new Set<string>()
  const kept = read.filter(({ parts, settings }) => settings || parts.notes.length > 0 || !parts.lines.every(isBlank))
  const slides = (kept.length > 0 ? kept : read.slice(0, 1)).map(({ range, parts, settings }, index): SlideSource => {
    const { lines: text, steps } = numberClickSteps(parts.lines)
    const anchored = parts.anchors.flatMap(id => comments.get(id) ?? [])
    anchored.forEach(comment => placed.add(comment.id))
    return { index, startLine: range.start + 1, endLine: Math.max(range.start + 1, range.end), settings, text: text.join('\n'),
      notes: parts.notes.join('\n\n'), comments: anchored, clickSteps: steps, retired: parts.retired }
  })
  return { frontmatter: front.yaml.join('\n'), slides, definitions: state.definitions, unplacedComments: [...comments.values()].filter(comment => !placed.has(comment.id)) }
}

/** Where each slide that `splitSlideSource` returns sits in the source. */
export const findSlideRanges = (lines: readonly string[], bodyStart: number): SlideRange[] => {
  const ranges = findRanges(lines, findHiddenLines(lines, bodyStart), bodyStart, true)
  const starts = new Set(splitSlideSource(lines.join('\n'), { bodyStart }).slides.map(slide => slide.startLine - 1))
  return ranges.filter(range => starts.has(range.start))
}

/**
 * Blank the settings of each slide for views that show the whole document. Markdown reads `layout: cover` above `---`
 * as a heading. Line numbers stay true, and a document without slide settings comes back unchanged.
 */
export const blankSlideSettings = (lines: readonly string[], bodyStart: number): readonly string[] => {
  if (!lines.some((line, index) => index >= bodyStart && /^(?:layout|transition|advance|hidden|background)[ \t]*:/.test(line))) return lines
  const out = [...lines]
  for (const { start, settings } of findRanges(lines, findHiddenLines(lines, bodyStart), bodyStart, true)) if (settings) out.fill('', start, settings[1] + 1)
  return out
}
