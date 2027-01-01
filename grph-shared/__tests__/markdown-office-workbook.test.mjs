import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import { buildWorkbookFromMarkdown, formatWorkbookNumber, listWorkbookSheets, readWorkbookAsMarkdown } from '../dist/office/markdownOfficeArtifacts.js'

const SOURCE = `# Plan

## Revenue

| Quarter | Revenue | Growth |
| --- | ---: | ---: |
| Q1 | $42,000 | 4.0% |
| Q2 | ($1,250.50) | 12.5% |

\`\`\`md
| Not | A table |
| --- | --- |
\`\`\`

## Team: 2026/27

| Name | Link |
| --- | --- |
| **Ana** \\| Lim | [site](https://example.com) |

## revenue

| Code |
| --- |
| A&B &lt;b> |
`

const change = (bytes, edits) => { const files = unzipSync(bytes); for (const [path, edit] of Object.entries(edits)) files[path] = strToU8(edit(files[path] ? strFromU8(files[path]) : '')); return zipSync(files) }

test('every table becomes a sheet with the name of its heading', () => {
  assert.deepEqual(listWorkbookSheets(SOURCE).map(sheet => sheet.name), ['Revenue', 'Team: 2026 27'.replace(':', ''), 'revenue 2'])
  const { bytes, sheets } = buildWorkbookFromMarkdown(SOURCE), files = unzipSync(bytes)
  assert.deepEqual(bytes, buildWorkbookFromMarkdown(SOURCE).bytes)
  assert.equal(sheets.length, 3)
  assert.match(strFromU8(files['xl/worksheets/sheet1.xml']), /<v>42000<\/v>/)
  assert.match(strFromU8(files['xl/worksheets/sheet2.xml']), /Ana \| Lim/, 'a cell holds the words without their Markdown')
  assert.match(strFromU8(files['[Content_Types].xml']), /sheet3\.xml/)
  assert.throws(() => buildWorkbookFromMarkdown('# No table'), /has no table/)
})

test('an Excel file opens as the same tables', () => {
  const { markdown, dropped } = readWorkbookAsMarkdown(buildWorkbookFromMarkdown(SOURCE).bytes)
  assert.deepEqual(dropped, [])
  assert.match(markdown, /^## Revenue\n\n\| Quarter \| Revenue \| Growth \|\n\| --- \| ---: \| ---: \|\n\| Q1 \| \$42,000 \| 4\.0% \|\n\| Q2 \| \(\$1,250\.50\) \| 12\.5% \|\n/)
  assert.match(markdown, /\| A&B &lt;b> \|/)
  assert.deepEqual(buildWorkbookFromMarkdown(markdown).bytes, buildWorkbookFromMarkdown(SOURCE).bytes, 'a second trip changes nothing')
})

test('shared words, dates, formulas, links and sheet titles are read', () => {
  const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c></row>
    <row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2" t="inlineStr"><is><t>Due</t></is></c></row>
    <row r="3"><c r="A3" t="s"><v>2</v></c><c r="C3" s="3"><f>TODAY()</f><v>46023</v></c></row>
    <row r="6"><c r="A6" t="b"><v>1</v></c><c r="B6" t="e"><v>#DIV/0!</v></c></row></sheetData>
    <mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells><hyperlinks><hyperlink ref="A3" r:id="rId7"/></hyperlinks></worksheet>`
  const bytes = change(buildWorkbookFromMarkdown('| A | B |\n| --- | --- |\n| x | 1 |').bytes, {
    'xl/worksheets/sheet1.xml': () => sheet,
    'xl/worksheets/_rels/sheet1.xml.rels': () => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/a" TargetMode="External"/><Relationship Id="rId8" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>',
    'xl/styles.xml': () => '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="4"><xf/><xf/><xf/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml': () => '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Work list</t></si><si><r><t>Ta</t></r><r><t>sk</t></r><rPh sb="0" eb="1"><t>no</t></rPh></si><si><t>Ship | it</t></si></sst>',
    'xl/_rels/workbook.xml.rels': text => text.replace('</Relationships>', '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'),
  })
  const { markdown, dropped } = readWorkbookAsMarkdown(bytes)
  assert.equal(markdown, '## Table\n\nWork list\n\n| Task | Due |\n| --- | ---: |\n| [Ship \\| it](https://example.com/a) | 2026-01-01 |\n\n| TRUE | #DIV/0! |\n| --- | --- |\n')
  assert.deepEqual(dropped, ['1 formula, whose results are kept', '1 merged cell', '1 sheet with charts or pictures'])
})

test('numbers read as their cells show them', () => {
  for (const [value, format, shown] of [
    [0.125, '0.0%', '12.5%'], [1234567.891, '#,##0.00', '1,234,567.89'], [-5, '#,##0', '-5'], [-5, '#,##0;(#,##0)', '(5)'], [0, '#,##0;(#,##0);-', '-'], [1500, '[$€-407] #,##0', '€ 1,500'], [7, '0" days"', '7 days'],
    [46023.75, 'd mmm yyyy h:mm', '2026-01-01 18:00'], [0.5, 'h:mm AM/PM', '12:00'], [1, 'yyyy-mm-dd', '1900-01-01'], [0.1 + 0.2, '', '0.3'], [12345, '0.00E+00', '12345'], [-0.001, '0.0', '0.0'], [3, '_-* #,##0_-', '3'],
  ]) assert.equal(formatWorkbookNumber(value, format), shown, `${value} as ${format}`)
  assert.equal(formatWorkbookNumber(0, 'yyyy-mm-dd', true), '1904-01-01')
})

test('files that are not workbooks say so', () => {
  const bytes = buildWorkbookFromMarkdown('| A |\n| --- |\n| 1 |').bytes
  assert.throws(() => readWorkbookAsMarkdown(strToU8('hello')), /Workbook: the file is not a \.xlsx package/)
  assert.throws(() => readWorkbookAsMarkdown(change(bytes, { 'xl/vbaProject.bin': () => 'x' })), /contains macros/)
  assert.deepEqual(readWorkbookAsMarkdown(change(bytes, { 'xl/workbook.xml': text => text.replace('state="visible"', 'state="hidden"') })).dropped, ['1 hidden sheet'])
})
