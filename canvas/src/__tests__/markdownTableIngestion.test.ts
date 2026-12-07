import { buildMarkdownJsonLd } from '@/features/parsers/markdownJsonLd'
import { serializeMarkdownPipeTable } from '@/features/markdown/ui/markdownDataViewSerialize'
import { parseMarkdownBlocks } from '@/lib/markdown'

export function testMarkdownAsciiTableFenceIngestionCreatesTableNodeWithCells() {
  const md = [
    '# Doc',
    '',
    '┌────┬────┐',
    '│ A  │ B  │',
    '├────┼────┤',
    '│ 1  │ 2  │',
    '└────┴────┘',
    '',
  ].join('\n')

  const jsonld = buildMarkdownJsonLd('test.md', md) as unknown as { ['@graph']?: unknown }
  const graph = (jsonld['@graph'] as unknown[]) || []
  const table = graph.find(n => (n as { ['@type']?: unknown })['@type'] === 'Table') as
    | { properties?: Record<string, unknown> }
    | undefined
  if (!table) throw new Error('expected a Table node')
  const props = table.properties || {}
  const header = props['table:header']
  const rows = props['table:rows']
  if (!Array.isArray(header) || header.join('|') !== 'A|B') {
    throw new Error(`unexpected table header: ${Array.isArray(header) ? header.join('|') : String(header)}`)
  }
  if (!Array.isArray(rows) || !Array.isArray(rows[0]) || (rows[0] as unknown[]).join('|') !== '1|2') {
    throw new Error('unexpected table rows')
  }
  const w = props['visual:width']
  const h = props['visual:height']
  if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) throw new Error('expected visual:width')
  if (typeof h !== 'number' || !Number.isFinite(h) || h <= 0) throw new Error('expected visual:height')
}

export function testMarkdownPipeTableIngestionCreatesTableNodeWithCells() {
  const md = [
    '# Doc',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
  ].join('\n')

  const jsonld = buildMarkdownJsonLd('test.md', md) as unknown as { ['@graph']?: unknown }
  const graph = (jsonld['@graph'] as unknown[]) || []
  const table = graph.find(n => (n as { ['@type']?: unknown })['@type'] === 'Table') as
    | { properties?: Record<string, unknown> }
    | undefined
  if (!table) throw new Error('expected a Table node')
  const props = table.properties || {}
  const header = props['table:header']
  const rows = props['table:rows']
  if (!Array.isArray(header) || header.join('|') !== 'A|B') {
    throw new Error(`unexpected table header: ${Array.isArray(header) ? header.join('|') : String(header)}`)
  }
  if (!Array.isArray(rows) || !Array.isArray(rows[0]) || (rows[0] as unknown[]).join('|') !== '1|2') {
    throw new Error('unexpected table rows')
  }

  const emptyLines = [...serializeMarkdownPipeTable({ columns: ['Only'], rows: [] }), '|']
  const emptyBlock = parseMarkdownBlocks(emptyLines, 0).find(item => item.kind === 'table')
  if (emptyBlock?.kind !== 'table' || JSON.stringify(emptyBlock.tableRows) !== JSON.stringify([['']])) {
    throw new Error('a lone pipe must preserve an empty one-column row')
  }

  const columns = ['First | field', 'Middle', 'Last | field']
  const expectedRows = [
    ['left|right', '0', 'false'],
    ['|leading', '', 'trailing|'],
    ['', 'middle', ''],
    [String.raw`path\name`, String.raw`\*literal\*`, '`code|span`'],
    ...Array.from({ length: 5 }, (_, count) => {
      const slashes = '\\'.repeat(count)
      return [`left${slashes}|right`, `tail${slashes}`, `end${slashes}|`]
    }),
  ]
  const lines = serializeMarkdownPipeTable({ columns, rows: expectedRows })
  for (const withOuterPipes of [true, false]) {
    const variant = withOuterPipes ? lines : lines.map((line, index) => {
      const row = expectedRows[index - 2]
      return row && (!row[0] || !row.at(-1)) ? line : line.slice(2, -2)
    })
    const block = parseMarkdownBlocks(variant, 0).find(item => item.kind === 'table')
    if (block?.kind !== 'table' || JSON.stringify(block.tableHeader) !== JSON.stringify(columns)
      || JSON.stringify(block.tableRows) !== JSON.stringify(expectedRows)) {
      throw new Error(`escaped table cells must round-trip through blocks (outer pipes: ${withOuterPipes})`)
    }
    const parsed = buildMarkdownJsonLd('escaped-table.md', variant.join('\n')) as { '@graph'?: unknown[] }
    const parsedTable = parsed['@graph']?.find(node => (node as { '@type'?: unknown })['@type'] === 'Table') as
      | { properties?: Record<string, unknown> }
      | undefined
    const properties = parsedTable?.properties
    if (JSON.stringify(properties?.['table:header']) !== JSON.stringify(columns)
      || JSON.stringify(properties?.['table:rows']) !== JSON.stringify(expectedRows)
      || properties?.['table:cols'] !== columns.length) {
      throw new Error(`escaped table cells must round-trip through Graph (outer pipes: ${withOuterPipes})`)
    }
  }
}

