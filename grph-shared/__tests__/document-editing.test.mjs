import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import * as word from '../dist/document/index.js'
import { png } from './fixtures/presentation.mjs'

const reopen = doc => word.openDocument(word.saveDocument(doc))
const sound = doc => { const again = reopen(doc); assert.deepEqual(word.checkDocument(again), []); return again }
const edit = (bytes, changes) => { const files = unzipSync(bytes); for (const [path, change] of Object.entries(changes)) files[path] = strToU8(change(files[path] ? strFromU8(files[path]) : '')); return zipSync(files) }
/** A file with these paragraphs as raw XML. */
const withBody = xml => word.openDocument(edit(word.saveDocument(word.createDocument()), { 'word/document.xml': text => text.replace('<w:body>', `<w:body>${xml}`) }))
const run = text => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`

test('typed functions build paragraphs, lists, tables, pictures, sections and page edges', () => {
  const doc = word.createDocument({ title: 'Built', author: 'Ana' })
  word.setPage(doc, { size: 'A4', margins: 'narrow' })
  const heading = word.addHeading(doc, 1, 'Report')
  word.addParagraph(doc, [{ text: 'Big ', bold: true, size: 14, color: '#C00000', font: 'Georgia' }, { text: 'words', underline: true, highlight: '#FFF59D' }], { align: 'justify', spaceBefore: 6, lineSpacing: 1.5, indentLeft: 18, firstLine: -9, shading: '#EEEEEE', border: { edges: ['top', 'bottom'] }, keepWithNext: true })
  word.addList(doc, ['One', { content: 'Inside', level: 1 }, 'Two'], { ordered: true, start: 4 })
  const table = word.addTable(doc, { headerRows: 1, rowHeight: 20, widths: [100, 50, 50], rows: [['Metric', { content: 'Both', columns: 2, align: 'center' }], [{ content: 'Tall', rows: 2, verticalAlign: 'center', shading: '#E9EFFC' }, '1', '2'], ['3', '4']] })
  word.setTableCell(doc, table, 1, 1, 'changed')
  word.addPicture(doc, png(300, 100), { alt: 'Logo', width: 90, align: 'center' })
  word.addParagraph(doc, 'Placed second', { after: heading })
  word.setPageEdge(doc, 'header', 'Plain'), word.setPageEdge(doc, 'header', 'Cover', { on: 'first' }), word.setPageEdge(doc, 'header', 'Left side', { on: 'even' }), word.setPageEdge(doc, 'footer', '{page} / {pages}')
  word.addSection(doc, { orientation: 'landscape', columns: 2 })
  word.addParagraph(doc, 'Wide page')
  const again = sound(doc), xml = strFromU8(unzipSync(word.saveDocument(again))['word/document.xml'])
  assert.deepEqual(word.documentOutline(again).map(({ level, text }) => [level, text]), [[1, 'Report']])
  assert.equal(word.documentText(again).split('\n')[1], 'Placed second')
  assert.match(word.documentText(again), /Tall\tchanged\t2/)
  assert.match(xml, /<w:gridSpan w:val="2"\/>/)
  assert.match(xml, /<w:vMerge w:val="restart"\/>[\s\S]*<w:vMerge\/>/)
  assert.equal((xml.match(/<w:sectPr/g) ?? []).length, 2)
  assert.match(xml, /<w:type w:val="nextPage"\/><w:pgSz [^>]*w:orient="landscape"\/>/)
  assert.deepEqual(word.documentProperties(again).author, 'Ana')
  assert.deepEqual([word.documentStatistics(again).tables, word.documentStatistics(again).pictures], [1, 1])
  word.unwrapTable(again, word.listBlocks(again).find(block => block.kind === 'table'))
  assert.equal(word.listBlocks(sound(again)).some(block => block.kind === 'table'), false)
})

test('a file keeps every part and element that the editor does not know', () => {
  const custom = '<?xml version="1.0"?>\r\n<data  a="1"><!-- kept --><b/></data>'
  const source = edit(word.buildDocumentFromMarkdown({ markdown: 'Hello {{name}}' }).bytes, { 'customXml/item1.xml': () => custom,
    'word/document.xml': text => text.replace('<w:sectPr>', '<w:sdt><w:sdtPr><w:alias w:val="Client"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>Inside</w:t></w:r></w:p></w:sdtContent></w:sdt><w:customXml w:element="x"/><w:sectPr>'),
    '[Content_Types].xml': text => text })
  const doc = word.openDocument(source), before = unzipSync(source)
  assert.deepEqual(word.fillDocument(doc, { name: 'Ada' }), { filled: 1, missing: [] })
  const after = unzipSync(word.saveDocument(doc))
  for (const path of Object.keys(before)) if (path !== 'word/document.xml') assert.deepEqual(after[path], before[path], path)
  assert.match(strFromU8(after['word/document.xml']), /Hello (?:<\/w:t><\/w:r><w:r><w:t xml:space="preserve">)?Ada[\s\S]*<w:alias w:val="Client"\/>[\s\S]*<w:customXml w:element="x"\/>/)
})

test('replace finds text that Word split over runs, in every part', () => {
  const doc = withBody(`<w:p>${run('Dear {{na')}<w:r><w:rPr><w:b/></w:rPr><w:t>me}}, hi {{other}}</w:t></w:r></w:p><w:p><w:fldSimple w:instr=" MERGEFIELD City ">${run('«City»')}</w:fldSimple></w:p>`)
  word.setPageEdge(doc, 'header', 'For {{name}}')
  assert.deepEqual(word.fillDocument(doc, { name: 'Ada', City: 'Oslo' }), { filled: 3, missing: ['other'] })
  assert.equal(word.documentText(sound(doc)), 'Dear Ada, hi {{other}}\nOslo')
  assert.match(word.readDocumentAsMarkdown(doc).markdown, /header: For Ada/)
  assert.equal(word.replaceText(doc, /(\w+), hi/, match => match.groups[0].toUpperCase()), 1)
  assert.equal(word.replaceText(doc, 'DEAR', 'To', { matchCase: false }), 1)
  assert.match(word.documentText(doc), /^To ADA /)
})

test('a tracked replacement can be accepted or rejected, one at a time or all at once', () => {
  const make = () => { const doc = withBody(`<w:p>${run('The old ')}${run('plan and the old cost')}</w:p>`); assert.equal(word.replaceText(doc, 'old', 'new', { track: { author: 'Ana', date: '2027-01-01T00:00:00Z' } }), 2); return sound(doc) }
  const before = 'The old plan and the old cost', after = 'The new plan and the new cost'
  const doc = make(), changes = word.listChanges(doc)
  assert.deepEqual(changes.map(({ kind, text, author }) => [kind, text, author]), [['delete', 'old', 'Ana'], ['insert', 'new', 'Ana'], ['delete', 'old', 'Ana'], ['insert', 'new', 'Ana']])
  assert.deepEqual([word.documentText(doc), word.documentText(doc, 'original')], [after, before])
  word.settleChanges(doc, 'reject', changes.slice(0, 2).map(change => change.id))
  assert.equal(word.documentText(sound(doc)), 'The old plan and the new cost')
  for (const [decision, text] of [['accept', after], ['reject', before]]) { const copy = make(); word.settleChanges(copy, decision); assert.equal(word.documentText(sound(copy)), text); assert.deepEqual(word.listChanges(copy), []) }
})

test('whole paragraphs, rows, moves and formatting settle like Word does', () => {
  const by = 'w:author="A"', make = () => withBody([
    `<w:p>${run('Keep')}</w:p>`, `<w:p><w:pPr><w:rPr><w:ins w:id="1" ${by}/></w:rPr></w:pPr><w:ins w:id="2" ${by}>${run('Added')}</w:ins></w:p>`,
    `<w:p><w:pPr><w:rPr><w:del w:id="3" ${by}/></w:rPr></w:pPr><w:del w:id="4" ${by}><w:r><w:delText>Gone</w:delText></w:r></w:del></w:p>`,
    `<w:p><w:moveFrom w:id="5" ${by}>${run('Moved ')}</w:moveFrom>${run('here')}<w:moveTo w:id="6" ${by}>${run(' Moved')}</w:moveTo></w:p>`,
    `<w:p><w:r><w:rPr><w:b/><w:rPrChange w:id="7" ${by}><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>Styled</w:t></w:r></w:p>`,
    `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/></w:tblGrid><w:tr><w:tc><w:p>${run('Row')}</w:p></w:tc></w:tr><w:tr><w:trPr><w:ins w:id="8" ${by}/></w:trPr><w:tc><w:p>${run('New row')}</w:p></w:tc></w:tr></w:tbl>`, `<w:p>${run('End')}</w:p>`].join(''))
  const accepted = make(), rejected = make()
  word.settleChanges(accepted, 'accept'), word.settleChanges(rejected, 'reject')
  assert.equal(word.documentText(sound(accepted)), 'Keep\nAdded\nhere Moved\nStyled\nRow\nNew row\nEnd')
  assert.equal(word.documentText(sound(rejected)), 'Keep\nGone\nMoved here\nStyled\nRow\nEnd')
  assert.match(word.readDocumentAsMarkdown(accepted).markdown, /\*\*Styled\*\*/)
  assert.match(word.readDocumentAsMarkdown(rejected).markdown, /(?<!\*)\*Styled\*(?!\*)/)
})

test('comments can be added, answered, resolved and removed', () => {
  const doc = withBody(`<w:p>${run('Check the total today')}</w:p>`), { element } = word.listBlocks(doc)[0]
  const id = word.addComment(doc, { author: 'Ana Lim', text: 'Which total?' }, { paragraph: element, on: 'the total' }), reply = word.replyToComment(doc, id, { author: 'Ben', text: 'Gross' })
  word.resolveComment(doc, id)
  const again = sound(doc)
  assert.deepEqual(word.listComments(again).map(({ about, author, text, resolved, replyTo }) => [about, author, text, resolved, replyTo]), [['the total', 'Ana Lim', 'Which total?', true, undefined], ['the total', 'Ben', 'Gross', false, id]])
  assert.equal(word.documentText(again), 'Check the total today')
  word.removeComment(again, reply), word.removeComment(again, id)
  assert.deepEqual(word.listComments(sound(again)), [])
  assert.throws(() => word.addComment(doc, { text: 'x' }, { paragraph: element, on: 'absent' }), /does not contain/)
})

test('pictures are replaced by path or alt text, and styles move between files', () => {
  const doc = word.createDocument()
  word.addPicture(doc, png(10, 10), { alt: 'Logo' }), word.addPicture(doc, png(20, 20), { alt: 'Chart' })
  assert.equal(word.replacePicture(doc, { alt: 'Logo' }, png(30, 30)), 1)
  const again = sound(doc)
  assert.deepEqual(word.listPictures(again).map(picture => [picture.alt, picture.bytes]), [['Logo', png(30, 30)], ['Chart', png(20, 20)]])
  assert.throws(() => word.replacePicture(doc, { alt: 'Logo' }, new Uint8Array(40)), /PNG, JPEG and GIF/)
  const brand = word.openDocument(edit(word.saveDocument(word.createDocument()), { 'word/styles.xml': text => text.replace('</w:styles>', '<w:style w:type="paragraph" w:styleId="Brand"><w:name w:val="Brand"/></w:style></w:styles>') }))
  word.copyStyles(brand, again)
  assert.ok(word.listStyles(sound(again)).some(style => style.name === 'Brand'))
  word.addParagraph(again, 'Styled', { style: 'Brand' })
  word.removeStyle(again, 'Brand')
  sound(again)
})

test('the checker names what Word would repair', () => {
  const problems = word.checkDocument(withBody('<w:p><w:bookmarkStart w:id="1" w:name="a"/><w:r><w:commentReference w:id="9"/><w:footnoteReference w:id="7"/></w:r></w:p><w:tbl><w:tr><w:tc/></w:tr></w:tbl>')).map(problem => problem.message)
  assert.deepEqual(problems, ['Bookmark 1 has no end.', 'Comment 9 has no text.', 'The footnote 7 has no text.', 'A table cell does not end with a paragraph.'])
})

test('unsafe or unsupported files are refused', () => {
  const base = word.saveDocument(word.createDocument())
  assert.throws(() => word.openDocument(edit(base, { 'word/document.xml': text => text.replace('?>', '?><!DOCTYPE x [<!ENTITY a "b">]>') })), /document type declarations/)
  assert.throws(() => word.openDocument(edit(base, { 'word/vbaProject.bin': () => 'x' })), /macros/)
  assert.throws(() => word.openDocument(edit(base, { 'word/document.xml': text => text.replace('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main') })), /Strict/)
  assert.throws(() => word.openDocument(edit(base, { '../x.xml': () => 'x' })), /unsafe path/)
})
