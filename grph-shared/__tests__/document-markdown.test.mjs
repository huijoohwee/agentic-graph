import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'

import { buildDocumentFromMarkdown, checkDocument, DOCUMENT_MIME_TYPE, documentText, listChanges, listComments, openDocument, readDocumentAsMarkdown } from '../dist/document/index.js'
import { png } from './fixtures/presentation.mjs'

const part = (bytes, path) => strFromU8(unzipSync(bytes)[path] ?? assert.fail(`${path} is missing`))
const round = (markdown, options = {}) => { const built = buildDocumentFromMarkdown({ markdown, ...options }); assert.deepEqual(checkDocument(openDocument(built.bytes)), []); return readDocumentAsMarkdown(built.bytes) }
const body = markdown => round(markdown).markdown.replace(/^---[\s\S]*?\n---\n\n/, '').trim()

test('the same Markdown gives the same bytes, with styles, lists, tables and properties', () => {
  const input = { title: 'Memo & Review', variables: { Quarter: 'Q3', Growth: 31.5 }, markdown: [
    '---', 'doc_kind: memo', '---', '# Memo {{Quarter}}', '## Two', '### Three', '#### Four', '##### Five', '###### Six', '',
    'Net **{{Growth}}%** with *care*, `code` and ~~old~~ & <safe> text.', '', '- One', '- Two', '1. First', '2. Second', '', '> Quoted.', '',
    '```txt', 'keep {{Quarter}}', '  second line', '```', '', '| Region | Revenue |', '| :--- | ---: |', '| APAC | $8,200 |',
  ].join('\n') }
  const first = buildDocumentFromMarkdown(input)
  assert.deepEqual(first.bytes, buildDocumentFromMarkdown(input).bytes)
  assert.equal(first.mimeType, DOCUMENT_MIME_TYPE)
  assert.deepEqual([first.title, first.headingCount, first.tableCount, first.findings], ['Memo & Review', 6, 1, []])
  const xml = part(first.bytes, 'word/document.xml')
  for (let level = 1; level <= 6; level += 1) assert.match(xml, new RegExp(`<w:pStyle w:val="Heading${level}"/>`))
  for (const expected of [/<w:b\/>/, /<w:i\/>/, /<w:strike\/>/, /w:ascii="Courier New"/, /<w:tblHeader\/>/, /31\.5%/, /&lt;safe&gt;/]) assert.match(xml, expected)
  // Word ignores line feeds inside text, so a code block needs real breaks.
  assert.match(xml, /keep \{\{Quarter\}\}<\/w:t><w:br\/><w:t xml:space="preserve"> {2}second line/)
  assert.deepEqual(checkDocument(openDocument(first.bytes)), [])
})

test('Markdown comes back from Word unchanged', () => {
  for (const source of [
    '# Title\n\nPlain **bold** *italic* ~~gone~~ `code` ==mark== <u>under</u> H<sub>2</sub>O x<sup>2</sup> `#C00000:red`.',
    '- One\n   - Inside\n      - Deeper\n- Two\n   1. First\n   2. Second\n- Three\n   1. Again\n\n3. Third\n4. Fourth\n\n- [x] Done\n- [ ] Open',
    '> Quoted words\n\n```\na < b\n  indented\n```\n\n---\n\n<!-- pagebreak -->\n\nAfter the break',
    'See [the site](https://example.com/a?b=1&c=2), [Numbers](#numbers) and a note[^1].\n\n## Numbers\n\n[^1]: With *care*.',
    '| Name | Value | Mid |\n| :--- | ---: | :---: |\n| A \\| B | **1** | x<br>y |\n| C |  | z |',
    '<table>\n<tr><th colspan="2">Wide</th><th>C</th></tr>\n<tr><td rowspan="2">Tall</td><td>b1</td><td align="right">c1</td></tr>\n<tr><td>b2</td><td>c2</td></tr>\n</table>',
    '<p align="center">Centred <strong>line</strong></p>',
    'A price of $5 or $6, snake_case, 2\\*3, \\[x\\] and {{Name}}.\n\n1\\. Not a list\n\n\\# Not a heading',
  ]) assert.equal(body(source), source)
})

test('tracked changes keep their author and time both ways', () => {
  const source = 'Closes in <del data-author="Ana &amp; Co" datetime="2027-01-01T08:00:00Z">March</del><ins data-author="Ana &amp; Co" datetime="2027-01-01T08:00:00Z">**April**</ins>.\n\n<ins data-author="Ben">A new paragraph.</ins>\n\nLast.'
  assert.equal(body(source), source)
  const built = buildDocumentFromMarkdown({ markdown: source }), doc = openDocument(built.bytes)
  assert.equal(built.changeCount, 3)
  assert.match(part(built.bytes, 'word/document.xml'), /<w:del w:id="\d+" w:author="Ana &amp; Co" w:date="2027-01-01T08:00:00Z"><w:r><w:delText/)
  assert.deepEqual(listChanges(doc).map(({ kind, author, text }) => [kind, author, text]), [['delete', 'Ana & Co', 'March'], ['insert', 'Ana & Co', 'April'], ['insert', 'Ben', 'A new paragraph.']])
  assert.equal(documentText(doc), 'Closes in April.\nA new paragraph.\nLast.')
  assert.equal(built.title, 'Closes in April.')
  assert.equal(documentText(doc, 'original'), 'Closes in March.\n\nLast.')
  assert.equal(readDocumentAsMarkdown(built.bytes, { view: 'original' }).markdown.split('---\n')[2].trim(), 'Closes in March.\n\nLast.')
  const clean = buildDocumentFromMarkdown({ markdown: `${source}\n\n<del>Only old words.</del>`, review: false })
  assert.doesNotMatch(part(clean.bytes, 'word/document.xml'), /w:ins|w:del\b|Only old words/)
})

test('comments stay on their words, and loose ones on the first paragraph', () => {
  const source = 'Revenue `@comment:c-001`grew fast`@comment:c-001` again.\n\n<!-- appendix -->\n<!-- comment | id: c-001 | author: Ben Ong | text: Is this audited? | ref: grew fast | resolved: true -->\n<!-- /appendix -->'
  assert.equal(body(source), source)
  const doc = openDocument(buildDocumentFromMarkdown({ markdown: source, comments: [{ author: 'Cy', text: 'Overall: good' }] }).bytes)
  assert.deepEqual(listComments(doc).map(({ author, text, resolved, about }) => [author, text, resolved, about]), [['Ben Ong', 'Is this audited?', true, 'grew fast'], ['Cy', 'Overall: good', false, 'Revenue grew fast again.']])
  assert.deepEqual(checkDocument(doc), [])
  const clean = unzipSync(buildDocumentFromMarkdown({ markdown: source, review: false }).bytes)
  assert.equal(clean['word/comments.xml'], undefined)
})

test('pictures, page settings, headers and contents', () => {
  const markdown = '---\ntitle: Report\ndocument:\n  header: Quarterly report\n  footer: Page {page} of {pages}\n  firstHeader: Draft\n  size: A4\n  orientation: landscape\n---\n\n# Report\n\n[[toc]]\n\n![Logo](img/logo.png)\n\n![Lost](img/none.png)\n\n## Next'
  const built = buildDocumentFromMarkdown({ markdown, assets: { 'img/logo.png': png(400, 200) } }), read = readDocumentAsMarkdown(built.bytes, { assetFolder: 'media' })
  assert.deepEqual(built.findings, ['The picture "img/none.png" was left out: the file was not available, or it is not a PNG, JPEG or GIF.'])
  assert.deepEqual(Object.keys(read.assets), ['media/image1.png'])
  assert.deepEqual(read.assets['media/image1.png'], png(400, 200))
  for (const line of ['  header: Quarterly report', '  footer: Page {page} of {pages}', '  firstHeader: Draft', '  size: A4', '  orientation: landscape', '[[toc]]', '![Logo](media/image1.png)']) assert.ok(read.markdown.split('\n').includes(line), line)
  const xml = part(built.bytes, 'word/document.xml')
  assert.match(xml, /TOC \\o "1-3"/)
  assert.match(xml, /<w:hyperlink w:anchor="_next"/)
  assert.match(xml, /<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"\/>/)
  assert.match(xml, /<w:titlePg\/>/)
  assert.deepEqual(checkDocument(openDocument(built.bytes)), [])
})

test('addresses may stand in lines of their own', () => {
  const data = `data:image/png;base64,${Buffer.from(png(20, 10)).toString('base64')}`
  const read = round(`See [the site][home] and ![Logo][pic].\n\n\`[home]: stays\`\n\n[home]: https://example.com\n[pic]: ${data}`)
  assert.match(read.markdown, /See \[the site\]\(https:\/\/example\.com\) and !\[Logo\]\(image1\.png\)\.\n\n`\[home\]: stays`/)
  assert.deepEqual(read.assets['image1.png'], png(20, 10))
})

test('a template keeps its styles, page and headers, and its text is replaced', () => {
  const template = buildDocumentFromMarkdown({ markdown: '---\ndocument:\n  header: Northwind\n  size: A4\n---\n\n# Old\n\nOld words' }).bytes
  const built = buildDocumentFromMarkdown({ markdown: '# New\n\n1. One', template }), read = readDocumentAsMarkdown(built.bytes)
  assert.match(read.markdown, /header: Northwind\n {2}size: A4/)
  assert.match(read.markdown, /# New\n\n1\. One/)
  assert.doesNotMatch(read.markdown, /Old/)
  assert.deepEqual(checkDocument(openDocument(built.bytes)), [])
})

test('empty Markdown and broken files are refused with a reason', () => {
  assert.throws(() => buildDocumentFromMarkdown({ markdown: '  \n ' }), /one or more bounded blocks/)
  assert.throws(() => openDocument(new Uint8Array([1, 2, 3, 4])), /not a \.docx package/)
  assert.throws(() => openDocument(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), /password or an older format/)
  assert.throws(() => buildDocumentFromMarkdown({ markdown: 'x'.repeat(512_001) }), /maximum bounded/)
})

test('replies stay with the comment they answer', () => {
  const doc = openDocument(buildDocumentFromMarkdown({ markdown: 'One line', comments: [{ author: 'Ana', text: 'Why?', replies: [{ author: 'Ben', text: 'Because' }] }] }).bytes)
  assert.deepEqual(listComments(doc).map(({ text, replyTo, about }) => [text, replyTo !== undefined, about]), [['Why?', false, 'One line'], ['Because', true, 'One line']])
  assert.deepEqual(checkDocument(doc), [])
})

test('columns fit their longest word, and a very wide table gets smaller type instead of broken words', () => {
  const widths = bytes => [...part(bytes, 'word/document.xml').matchAll(/<w:gridCol w:w="(\d+)"/g)].map(match => Number(match[1]))
  const few = buildDocumentFromMarkdown({ markdown: '| No | Description |\n| --- | --- |\n| 1 | A long sentence that needs most of the page width to read well |' }), [narrow, wide] = widths(few.bytes)
  assert.ok(wide > narrow * 3 && Math.abs(narrow + wide - 9360) <= 2)
  const names = ['Identifier', 'Parent', 'Kind', 'Operation', 'Completed', 'Milliseconds', 'Processor', 'Resident', 'Tokens', 'Estimated', 'Model'], many = buildDocumentFromMarkdown({ markdown: `| ${names.join(' | ')} |\n|${' --- |'.repeat(11)}\n|${' Unknown |'.repeat(11)}` })
  assert.ok(Math.abs(widths(many.bytes).reduce((sum, width) => sum + width) - 9360) <= 11)
  assert.match(part(many.bytes, 'word/document.xml'), /<w:sz w:val="1[2-9]"\/>/)
  assert.doesNotMatch(part(few.bytes, 'word/document.xml'), /<w:tbl>[\s\S]*<w:sz /)
})

test('a slide deck saved as a document leaves its slide settings behind', () => {
  const { markdown } = readDocumentAsMarkdown(buildDocumentFromMarkdown({ markdown: '---\ntitle: D\n---\n\n---\nlayout: cover\n---\n\n# One\n\nWords\n\n---\ntransition: wipe\n---\n\n# Two' }).bytes)
  assert.ok(!/layout|transition/.test(markdown), markdown)
  assert.deepEqual(markdown.match(/^# .*/gm), ['# One', '# Two'])
})
