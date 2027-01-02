import { lexMarkdown } from '@/features/markdown/ui/markdownPreviewLex'
import type { TokensTable } from '@/features/markdown/ui/MarkdownTokens'
import {
  appendMarkdownDataViewRow,
  buildMarkdownDataViewFromTableToken,
  deleteMarkdownDataViewColumn,
  duplicateMarkdownDataViewColumn,
  renameMarkdownDataViewColumn,
  updateMarkdownDataViewCells,
} from '@/features/markdown/ui/markdownDataViewModel'
import {
  containsMarkdownPipeTable,
  serializeMarkdownDataViewToTableLines,
  serializeMarkdownPipeTable,
} from '@/features/markdown/ui/markdownDataViewSerialize'
import { duplicateMarkdownLineRange, replaceMarkdownLineRange } from 'grph-shared/markdown/lineEditing'

export function testMarkdownDataViewInfersGroupAndTitleColumns() {
  const markdown = [
    '| Status | Owner | Column | Tags |',
    '| --- | --- | --- | --- |',
    '| Try the Edgeless Canvas | Done |  | A,C |',
    '| Observe what AFFiNE can do | Doing |  | B |',
    '| Visit AFFiNE | Done |  | 1 |',
    '| Invite and collaborate | Todo |  | 2 |',
  ].join('\n')

  const { tokens } = lexMarkdown(markdown)
  const tableTok = tokens.find(t => t.type === 'table') as unknown as (TokensTable & { startLine: number; endLine: number }) | undefined
  if (!tableTok) throw new Error('expected a table token')

  const view = buildMarkdownDataViewFromTableToken(tableTok)
  if (!view) throw new Error('expected dataview to be inferred from table')
  if (view.groupByColumnId !== 'col_1') {
    throw new Error(`expected groupByColumnId=col_1, got ${String(view.groupByColumnId)}`)
  }
  if (view.titleColumnId !== 'col_0') {
    throw new Error(`expected titleColumnId=col_0, got ${String(view.titleColumnId)}`)
  }
}

export function testMarkdownDataViewPreservesMarkdownImageCells() {
  const markdown = [
    '| Time | Frame (Thumbnail) | Objects |',
    '| --- | --- | --- |',
    '| 0:00 | ![Frame 0 thumbnail](/__video_frame?url=https%3A%2F%2Fexample.test%2Fwatch%3Fv%3Dabc&time=0&format=png) | tracked subject |',
    '| 0:01 | ![Frame 1 thumbnail](/__video_frame?url=https%3A%2F%2Fexample.test%2Fwatch%3Fv%3Dabc&time=1&format=png) | context object |',
  ].join('\n')

  const { tokens } = lexMarkdown(markdown)
  const tableTok = tokens.find(t => t.type === 'table') as unknown as (TokensTable & { startLine: number; endLine: number }) | undefined
  if (!tableTok) throw new Error('expected a table token')

  const view = buildMarkdownDataViewFromTableToken(tableTok)
  if (!view) throw new Error('expected dataview to be inferred from image table')
  const imageCell = view.rows[0]?.cells[1] || ''
  if (!imageCell.startsWith('![Frame 0 thumbnail](/__video_frame?')) {
    throw new Error(`expected data-view model to preserve Markdown image cell, got ${JSON.stringify(imageCell)}`)
  }
}

export function testMarkdownDataViewEditsRoundTripToMarkdownTable() {
  const markdown = [
    '## Data-intensive blocks',
    '',
    '| Status | Owner | Column | Tags |',
    '| --- | --- | --- | --- |',
    '| Try the Edgeless Canvas | Done |  | A,C |',
    '| Observe what AFFiNE can do | Doing |  | B |',
    '| Visit AFFiNE | Done |  | 1 |',
    '| Invite and collaborate | Todo |  | 2 |',
    '',
    'Tail',
  ].join('\n')

  const { tokens } = lexMarkdown(markdown)
  const tableTok = tokens.find(t => t.type === 'table') as unknown as (TokensTable & { startLine: number; endLine: number }) | undefined
  if (!tableTok) throw new Error('expected a table token')

  const startLine = tableTok.startLine
  const endLine = tableTok.endLine
  const baseView = buildMarkdownDataViewFromTableToken(tableTok)
  if (!baseView) throw new Error('expected dataview to be inferred from table')

  const updated = updateMarkdownDataViewCells({
    view: baseView,
    rowId: 'row_3',
    values: { [baseView.groupByColumnId as string]: 'Done' },
  })
  const withNewRow = appendMarkdownDataViewRow({ view: updated, seed: { [baseView.groupByColumnId as string]: 'Todo' } })

  const replacementLines = serializeMarkdownDataViewToTableLines(withNewRow)
  const next = replaceMarkdownLineRange({ markdownText: markdown, startLine, endLine, replacementLines })
  if (!next.includes('| Invite and collaborate | Done |')) {
    throw new Error('expected updated status written to markdown table')
  }
  if (!next.includes('|  | Todo |')) {
    throw new Error('expected new row appended to markdown table')
  }
}

export function testGeneratedMarkdownPipeTableUsesCanonicalHtmlFreePersistenceFormat() {
  const lines = serializeMarkdownPipeTable({
    columns: ['Name', 'Count', 'Notes'],
    alignments: ['left', 'right', 'center'],
    rows: [['Alpha | Beta', 2, 'first<br/>second\nthird']],
  })
  const markdown = lines.join('\n')

  if (!containsMarkdownPipeTable(markdown)) {
    throw new Error(`expected canonical serializer output to be detected as a Markdown pipe table, got ${JSON.stringify(markdown)}`)
  }
  if (!markdown.includes('| Alpha \\| Beta | 2 | first second third |')) {
    throw new Error(`expected pipes to be escaped and HTML/newlines normalized centrally, got ${JSON.stringify(markdown)}`)
  }
  if (!/^\| -+ \| -+: \| :-+: \|$/m.test(markdown)) {
    throw new Error(`expected canonical right and center alignment markers, got ${JSON.stringify(markdown)}`)
  }
  if (/<(?:table|br)\b/i.test(markdown)) {
    throw new Error(`generated table persistence must not contain authored table HTML, got ${JSON.stringify(markdown)}`)
  }
}

export function testMarkdownDataViewColumnCrudRoundTripsToMarkdownTable() {
  const markdown = [
    '| Title | Status | Notes |',
    '| --- | --- | --- |',
    '| Cold Open | Draft | Merge overlapping requests before implementation. |',
    '| Reveal | Review | Same source stays in sync across surfaces. |',
  ].join('\n')

  const { tokens } = lexMarkdown(markdown)
  const tableTok = tokens.find(t => t.type === 'table') as unknown as (TokensTable & { startLine: number; endLine: number }) | undefined
  if (!tableTok) throw new Error('expected a table token')

  const baseView = buildMarkdownDataViewFromTableToken(tableTok)
  if (!baseView) throw new Error('expected dataview to be inferred from table')

  const duplicated = duplicateMarkdownDataViewColumn({
    view: baseView,
    columnId: 'col_2',
  })
  const duplicatedColumnId = duplicated.columns.find(column => !baseView.columns.some(existing => existing.id === column.id))?.id
  if (!duplicatedColumnId) {
    throw new Error('expected duplicate column id to be created')
  }

  const renamed = renameMarkdownDataViewColumn({
    view: duplicated,
    columnId: duplicatedColumnId,
    nextName: 'Storyboard Notes',
  })

  const deleted = deleteMarkdownDataViewColumn({
    view: renamed,
    columnId: 'col_1',
  })

  const replacementLines = serializeMarkdownDataViewToTableLines(deleted)
  const next = replaceMarkdownLineRange({
    markdownText: markdown,
    startLine: tableTok.startLine,
    endLine: tableTok.endLine,
    replacementLines,
  })

  if (!next.includes('| Title | Notes | Storyboard Notes |')) {
    throw new Error('expected renamed duplicate header written to markdown table')
  }
  if (next.includes('| Title | Status |')) {
    throw new Error('expected deleted column to be removed from markdown table output')
  }
  if (!next.includes('| Cold Open | Merge overlapping requests before implementation. | Merge overlapping requests before implementation. |')) {
    throw new Error('expected duplicated text values to persist in markdown table output')
  }
}

export function testDuplicateMarkdownLineRangeKeepsBlockSeparation() {
  const markdown = [
    '# Title',
    '',
    'Alpha paragraph.',
    '',
    'Tail paragraph.',
  ].join('\n')
  const duplicated = duplicateMarkdownLineRange({
    markdownText: markdown,
    startLine: 3,
    endLine: 3,
  })
  if (!duplicated.markdownText.includes('Alpha paragraph.\n\nAlpha paragraph.\n\nTail paragraph.')) {
    throw new Error(`expected duplicated markdown block to remain separated by blank lines, got ${JSON.stringify(duplicated.markdownText)}`)
  }
  if (duplicated.duplicatedStartLine !== 5 || duplicated.duplicatedEndLine !== 5) {
    throw new Error(`expected duplicated range to resolve to line 5, got ${duplicated.duplicatedStartLine}-${duplicated.duplicatedEndLine}`)
  }
}
