import { splitMarkdownLines, parseMarkdownFrontmatter } from '@/lib/markdown'
import { slideChartFence } from 'grph-shared/presentation/slideChart'

const ROWS = 10, CHART_ROWS = 8, METRICS = 6
const START = '<!-- dashboard:generated:start -->', END = '<!-- dashboard:generated:end -->'
type Section = { title: string; lines: string[] }

const cellsOf = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim())
const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`
const plain = (value: string): string => value.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
const figure = (value: string): number => { const text = plain(value).replace(/,/g, ''); return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : Number.NaN }
const slide = (title: string, body: readonly string[], settings: readonly string[] = []): string =>
  [settings.length > 0 ? `---\n${settings.join('\n')}\n---` : '---', `# ${title}`, ...body.filter(Boolean)].join('\n\n')

const readSections = (lines: readonly string[]): Section[] => {
  const sections: Section[] = []
  for (const line of lines) {
    const heading = /^##\s+(.+)$/.exec(line)
    if (heading) sections.push({ title: heading[1]!.trim(), lines: [] })
    else sections.at(-1)?.lines.push(line)
  }
  return sections
}

/** A table on as many slides as it needs. Columns nobody measured are named once instead of filling the page. */
const tableSlides = ({ title, lines }: Section): string[] => {
  const table = lines.filter(line => /^\s*\|/.test(line)), lead = lines.filter(line => line.trim() && !/^\s*\|/.test(line)).join(' ').trim()
  const head = cellsOf(table[0]!), rows = table.slice(2).map(cellsOf)
  const kept = head.map((_, column) => column).filter(column => rows.length === 0 || rows.some(cells => !/^(?:Unknown)?$/.test(cells[column] ?? '')))
  const missing = head.filter((_, column) => !kept.includes(column)), pick = (cells: readonly string[]): string[] => kept.map(column => cells[column] ?? '')
  const numeric = kept.map(column => rows.length > 0 && rows.every(cells => !Number.isNaN(figure(cells[column] ?? '')) || /^(?:Unknown)?$/.test(cells[column] ?? '')))
  const rule = row(numeric.map(number => number ? '---:' : '---')), pages = Math.max(1, Math.ceil(rows.length / ROWS))
  const note = [lead, missing.length > 0 && rows.length > 0 ? `No values: ${missing.join(', ')}` : ''].filter(Boolean).join('. ')
  const values = rows.map(cells => figure(cells[kept[1] ?? 0] ?? ''))
  // A short ranking reads faster as bars. The table beside it keeps the exact figures.
  const ranked = pages === 1 && kept.length >= 2 && rows.length >= 2 && rows.length <= CHART_ROWS && values.every(value => value >= 0) && values.some(value => value > 0)
  return Array.from({ length: pages }, (_, page) => slide(pages > 1 ? `${title} (${page + 1} of ${pages})` : title, [
    [row(pick(head)), rule, ...rows.slice(page * ROWS, (page + 1) * ROWS).map(cells => row(pick(cells)))].join('\n'),
    ...(ranked ? ['::right::', slideChartFence({ kind: 'xy', title: '', horizontal: true, xTitle: '', yTitle: plain(head[kept[1]!]!), yMin: null, yMax: null, categories: rows.map(cells => plain(cells[kept[0]!]!)), series: [{ name: plain(head[kept[1]!]!), type: 'bar', values }] })] : []),
    note ? `> ${note}` : '',
  ]))
}

/**
 * Lay a saved dashboard out as slides: a cover, its single figures as cards, and each table on pages people can read.
 * Every figure comes from the document. Returns null for Markdown that is not a generated dashboard.
 */
export const dashboardDeckMarkdown = (text: string): string | null => {
  const lines = splitMarkdownLines(text), start = lines.findIndex(line => line.trim() === START), end = lines.findIndex(line => line.trim() === END)
  if (start < 0 || end < start) return null
  const { meta, startIndex } = parseMarkdownFrontmatter(lines), before = lines.slice(startIndex, start)
  const title = /^#\s+(.+)$/m.exec(before.join('\n'))?.[1]?.trim() || String(meta.title || 'Dashboard'), observed = before.find(line => line.startsWith('Observed:')) ?? ''
  const slides = [slide(title, [observed.replace(/^Observed:\s*/, '')], ['layout: cover'])]
  let cards: Array<{ title: string; value: string }> = []
  const flush = (): void => {
    if (cards.length === 1) slides.push(slide(cards[0]!.title, [cards[0]!.value]))
    else for (let at = 0; at < cards.length; at += METRICS) slides.push(slide(cards.length > METRICS ? `Key figures (${at / METRICS + 1})` : 'Key figures', [cards.slice(at, at + METRICS).map(card => `- **${card.title}**: ${card.value}`).join('\n')]))
    cards = []
  }
  for (const section of readSections(lines.slice(start + 1, end))) {
    const content = section.lines.map(line => line.trim()).filter(Boolean)
    if (content.some(line => line.startsWith('|'))) { flush(); slides.push(...tableSlides(section)) }
    else if (content.length === 1 && content[0]!.length <= 40 && section.title.length <= 34) cards.push({ title: section.title, value: content[0]! })
    else if (content.length > 0) { flush(); slides.push(slide(section.title, [content.join('\n\n')])) }
  }
  flush()
  return `---\ntitle: ${JSON.stringify(plain(title))}\n---\n\n${slides.join('\n\n')}\n`
}
