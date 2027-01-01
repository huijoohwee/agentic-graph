import { findCodeSpans } from './inlineRuns.js'
import { createFenceTracker, splitFrontmatter, splitLines } from './markdownLines.js'
import { extractHtmlAttr } from './mediaHtml.js'

/** A tracked change in Markdown is a plain `<ins>` or `<del>` element, which every Markdown viewer already shows. */
export type MarkdownChange = { index: number; kind: 'insert' | 'delete'; author: string; date: string; text: string; start: number; end: number; /** Line number, from 1. */ line: number }
export type ChangeAuthor = { author?: string; date?: string }

const ELEMENT = /<(ins|del)\b([^<>]*)>((?:(?!<\/?(?:ins|del)\b)[\s\S])*)<\/\1>/gi
const MAX_DIFF = 4_000_000

/** Character ranges that hold code or the document header, where tags are only text. */
const literalRanges = (markdown: string): Array<[number, number]> => {
  const lines = splitLines(markdown), { bodyStart } = splitFrontmatter(lines), inFence = createFenceTracker(), ranges: Array<[number, number]> = []
  let at = 0
  lines.forEach((line, index) => {
    if (index < bodyStart || inFence(line)) ranges.push([at, at + line.length])
    else for (const span of findCodeSpans(line)) ranges.push([at + span.start, at + span.end])
    at += line.length + 1
  })
  return ranges
}
export const listMarkdownChanges = (markdown: string): MarkdownChange[] => {
  if (!/<(?:ins|del)\b/i.test(markdown)) return []
  const source = markdown.replace(/\r\n?/g, '\n'), literal = literalRanges(source)
  let line = 1, seen = 0
  return [...source.matchAll(ELEMENT)].filter(match => !literal.some(([start, end]) => match.index >= start && match.index < end)).map((match, index) => {
    for (; seen < match.index; seen += 1) if (source[seen] === '\n') line += 1
    return { index, line, kind: match[1]!.toLowerCase() === 'ins' ? 'insert' : 'delete', author: extractHtmlAttr(match[2]!, 'data-author').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&'), date: extractHtmlAttr(match[2]!, 'datetime'), text: match[3]!, start: match.index, end: match.index + match[0].length }
  })
}

const isTableRow = (line: string): boolean => /^\s*\|.*\|\s*$/.test(line)
/** Accept or reject changes: all of them, or those at the given positions in `listMarkdownChanges`. */
export const settleMarkdownChanges = (markdown: string, decision: 'accept' | 'reject', only?: readonly number[]): string => {
  const source = markdown.replace(/\r\n?/g, '\n'), changes = listMarkdownChanges(source).filter(change => !only || only.includes(change.index))
  if (changes.length === 0) return markdown
  const emptied = new Set<number>()
  let text = source
  for (const change of [...changes].reverse()) {
    const keep = (change.kind === 'insert') === (decision === 'accept')
    text = text.slice(0, change.start) + (keep ? change.text : '') + text.slice(change.end)
    if (!keep) emptied.add(change.line - 1)
  }
  // Lines are only removed when a change took the last words out of them.
  const lines = text.split('\n'), gone = new Set([...emptied].filter(index => {
    const line = lines[index] ?? ''
    return isTableRow(line) ? line.split('|').every(cell => !cell.trim()) : /^\s*(?:(?:#{1,6}|[-+*]|\d{1,9}[.)]|>)(?:\s+\[[ xX]\])?)?\s*$/.test(line)
  }))
  return lines.filter((line, index) => !gone.has(index) && !(line === '' && lines[index - 1] === '' && gone.size > 0) && !(line === '' && gone.has(index - 1) && (index < 2 || lines[index - 2] === ''))).map((line, _, all) => all.length > 0 && emptied.size > 0 ? line.replace(/(\S) {2,}(?=\S)/g, '$1 ') : line).join('\n')
}

type Step<T> = { kind: 'same' | 'insert' | 'delete'; value: T }
const diff = <T>(before: readonly T[], after: readonly T[]): Array<Step<T>> => {
  let head = 0, tail = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head += 1
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1
  const a = before.slice(head, before.length - tail), b = after.slice(head, after.length - tail), steps: Array<Step<T>> = before.slice(0, head).map(value => ({ kind: 'same', value }))
  if (a.length * b.length > MAX_DIFF) steps.push(...a.map(value => ({ kind: 'delete' as const, value })), ...b.map(value => ({ kind: 'insert' as const, value })))
  else {
    const width = b.length + 1, table = new Uint32Array((a.length + 1) * width)
    for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1)
      table[i * width + j] = a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    for (let i = 0, j = 0; i < a.length || j < b.length;) {
      if (i < a.length && j < b.length && a[i] === b[j]) { steps.push({ kind: 'same', value: a[i]! }); i += 1; j += 1 }
      else if (i < a.length && (j >= b.length || table[(i + 1) * width + j]! >= table[i * width + j + 1]!)) { steps.push({ kind: 'delete', value: a[i]! }); i += 1 }
      else { steps.push({ kind: 'insert', value: b[j]! }); j += 1 }
    }
  }
  return [...steps, ...before.slice(before.length - tail).map(value => ({ kind: 'same' as const, value }))]
}

// Formatted words, links, code and earlier changes stay whole, so a new tag never lands inside them.
const TOKENS = /<(ins|del)\b[^<>]*>[\s\S]*?<\/\1>|(`+)(?!`)[\s\S]*?[^`]\2(?!`)|!?\[[^\]\n]*\]\([^)\n]*\)|\[\^[^\]\s]+\]|\*\*\S(?:[^\n]*?\S)?\*\*|~~\S(?:[^\n]*?\S)?~~|==\S(?:[^\n]*?\S)?==|(?<![*\p{L}\p{N}])\*[^\s*](?:[^*\n]*[^\s*])?\*(?!\*)|<[^<>\n]+>|\{\{[^{}\n]*\}\}|[\p{L}\p{N}\p{M}'’_-]+|\s+|[\s\S]/gu
const isChange = (token: string): boolean => /^<(?:ins|del)\b/i.test(token)
const PREFIX = /^(\s*(?:(?:#{1,6}|[-+*]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?|(?:>\s?)+)?)([\s\S]*)$/

/**
 * Compare two versions of a Markdown text and return the new one with its edits marked as tracked changes.
 * Code, the document header and comments change without a mark; `untracked` counts those lines.
 */
export const trackMarkdownEdit = (before: string, after: string, by: ChangeAuthor = {}): { markdown: string; changes: number; untracked: number } => {
  const attributes = `${by.author ? ` data-author="${by.author.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"` : ''}${by.date ? ` datetime="${by.date.replace(/[^\w:.+-]/g, '')}"` : ''}`
  let changes = 0, untracked = 0
  const mark = (tag: 'ins' | 'del', text: string): string => { if (!text.trim()) return tag === 'ins' ? text : ''; changes += 1; return `<${tag}${attributes}>${text}</${tag}>` }
  const words = (from: string, to: string): string => {
    const steps = diff(from.match(TOKENS) ?? [], to.match(TOKENS) ?? [])
    // A lone space between two edits joins them, so a rewritten phrase reads as one change.
    let out = '', removed = '', added = ''
    const flush = (): void => { if (removed || added) { const lead = /^\s*/.exec(added && removed ? '' : added)![0]; out += mark('del', removed) + (added.trim() ? lead + mark('ins', added.slice(lead.length)) : added) } removed = ''; added = '' }
    steps.forEach(({ kind, value }, index) => {
      if (kind !== 'same' && isChange(value)) { flush(); if (kind === 'insert') out += value; return }
      if (kind === 'delete') removed += value
      else if (kind === 'insert') added += value
      else if (/^ +$/.test(value) && removed && added && steps[index + 1] && steps[index + 1]!.kind !== 'same') { removed += value; added += value }
      else { flush(); out += value }
    })
    flush()
    return out
  }
  const cells = (line: string): string[] => line.trim().slice(1, -1).split(/(?<!\\)\|/)
  const isDelimiter = (line: string): boolean => isTableRow(line) && cells(line).every(cell => /^\s*:?-{3,}:?\s*$/.test(cell))
  const whole = (tag: 'ins' | 'del', line: string): string => {
    if (!line.trim()) return line
    if (isTableRow(line)) return `|${cells(line).map(cell => cell.trim() ? ` ${mark(tag, cell.trim())} ` : cell).join('|')}|`
    const [, prefix = '', text = ''] = PREFIX.exec(line) ?? []
    return prefix + (isChange(text) ? text : mark(tag, text))
  }
  const pair = (from: string, to: string): string[] => {
    if (isTableRow(from) && isTableRow(to) && !isDelimiter(from) && !isDelimiter(to)) {
      const a = cells(from), b = cells(to)
      if (a.length === b.length) return [`|${b.map((cell, index) => cell === a[index] ? cell : ` ${words(a[index]!.trim(), cell.trim())} `).join('|')}|`]
    }
    const [, left = '', old = ''] = PREFIX.exec(from) ?? [], [, right = '', next = ''] = PREFIX.exec(to) ?? []
    const shared = (old.match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => next.includes(word)).length
    return left === right && old.trim() && next.trim() && shared > 0 ? [left + words(old, next)] : [whole('del', from), ...(left === right && left ? [] : ['']), whole('ins', to)]
  }

  const from = splitLines(before), to = splitLines(after), fenceBefore = createFenceTracker(), fenceAfter = createFenceTracker()
  const headBefore = splitFrontmatter(from).bodyStart, headAfter = splitFrontmatter(to).bodyStart
  const plain = (lines: string[], head: number, inFence: (line: string) => boolean): Set<string> => new Set(lines.filter((line, index) => index < head || inFence(line) || /^\s*<!--.*-->\s*$|^\s*\[\^[^\]]+\]:/.test(line) || isDelimiter(line)))
  const plainBefore = plain(from, headBefore, fenceBefore), plainAfter = plain(to, headAfter, fenceAfter), out: string[] = []
  const steps = diff(from, to)
  for (let index = 0; index < steps.length;) {
    if (steps[index]!.kind === 'same') { out.push(steps[index]!.value); index += 1; continue }
    const removed: string[] = [], added: string[] = []
    for (; index < steps.length && steps[index]!.kind !== 'same'; index += 1) (steps[index]!.kind === 'delete' ? removed : added).push(steps[index]!.value)
    const old = removed.filter(line => !plainBefore.has(line)), fresh = added.filter(line => !plainAfter.has(line))
    untracked += removed.length - old.length + added.length - fresh.length
    const filledOld = old.filter(line => line.trim()), filledNew = fresh.filter(line => line.trim())
    let taken = 0
    for (const line of added) {
      if (plainAfter.has(line) || !line.trim()) { out.push(line); continue }
      const partner = filledNew.length === filledOld.length || taken < filledOld.length ? filledOld[taken] : undefined
      taken += 1
      out.push(...(partner === undefined ? [whole('ins', line)] : pair(partner, line)))
    }
    for (const line of filledOld.slice(taken)) { if (out.at(-1)?.trim() && !/^\s*(?:[-+*]|\d{1,9}[.)]|\|)/.test(line)) out.push(''); out.push(whole('del', line)) }
    // Keep the blank line that separated a removed paragraph from the next one.
    if (taken === 0 && old.at(-1) === '' ) out.push('')
  }
  return { markdown: out.join('\n'), changes, untracked }
}
