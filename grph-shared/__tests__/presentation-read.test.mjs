import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import {
  buildPresentationArtifactFromDeck, buildPresentationArtifactFromMarkdown, checkPresentation, openPresentation, readPresentation, readPresentationAsMarkdown, renderSlideDeckSvg,
} from '../dist/presentation/index.js'
import { png } from './fixtures/presentation.mjs'

const build = (markdown, extra = {}) => buildPresentationArtifactFromMarkdown({ markdown, includeComments: true, ...extra }).bytes
const change = (bytes, edit) => { const files = Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, part]) => [path, /\.(?:xml|rels)$/.test(path) ? strFromU8(part) : part])); edit(files); return zipSync(Object.fromEntries(Object.entries(files).map(([path, part]) => [path, typeof part === 'string' ? strToU8(part) : part]))) }
const DECK = `---
title: Board pack
---

# Board pack

For the board

<!-- notes: Open with cash | runway. -->

---
transition: wipe
advance: 8
---

# Revenue grew 64%

<v-clicks effect="fly-in">

- Cloud **up** 20%
- Data up [12%](https://example.com/a)

</v-clicks>

\`\`\`mermaid
xychart-beta
%% chart: stacked
  title "Revenue"
  x-axis [Q1, Q2]
  y-axis "USD m" 0 --> 10
  bar "Cloud" [4, 5]
  bar "Data" [1, 2]
\`\`\`

> Actual, audited

---
hidden: true
background: '#14213D'
---

# Table and photo

| Metric | Q3 |
| --- | ---: |
| **Revenue** | $1.48M |

::right::

<v-click effect="zoom">![Team photo](a.png)</v-click>

---

# Numbers \`@comment:k\`

- **Revenue**: $1.5M
- **Margin**: 45%

<!-- appendix -->
<!-- comment | id: k | author: Ana Lim | date: 2027-01-02T10:00:00Z | text: Check this -->
<!-- /appendix -->
`

test('a deck survives the trip to PowerPoint and back', () => {
  const { markdown, assets, dropped, slideCount, commentCount, title } = readPresentationAsMarkdown(build(DECK, { assets: { 'a.png': png(40, 20) } }))
  assert.deepEqual([slideCount, commentCount, title, dropped, Object.keys(assets)], [4, 1, 'Board pack', [], ['media/image1.png']])
  for (const piece of ['layout: cover', '<!-- notes: Open with cash | runway. -->', 'transition: wipe\nadvance: 8', '- <v-click at="1" effect="fly-in">Cloud **up** 20%</v-click>', '[12%](https://example.com/a)</v-click>',
    '%% chart: stacked', 'y-axis "USD m" 0 --> 10', 'bar "Data" [1, 2]', '> Actual, audited', "hidden: true\nbackground: '#14213D'", '| **Revenue** | $1.48M |', '::right::\n\n<v-click at="1" effect="zoom">![Team photo](media/image1.png)</v-click>',
    '- **Margin**: 45%', '# Numbers `@comment:k`'.replace('k`', 'c1`'), '<!-- comment | id: c1 | author: Ana Lim | date: 2027-01-02T10:00:00Z | text: Check this -->']) assert.ok(markdown.includes(piece), `${piece}\n---\n${markdown}`)
  const again = readPresentationAsMarkdown(build(markdown, { assets }))
  assert.equal(again.markdown, markdown, 'reading what was written changes nothing')
})

test('words that look like Markdown stay words', () => {
  const source = '# R&amp;D a&#47;b &amp;amp; H<sub>2</sub>O Costs \\* rise_by 2\\*3 & \\[x\\]\n\nSnake_case and 5 \\* 4 = 20 \\<b>\n\n\\# not a title\n\n2024\\. A year', once = readPresentationAsMarkdown(build(source)).markdown
  const words = bytes => readPresentation(openPresentation(bytes)).deck.slides[0].elements.map(element => element.text)
  assert.deepEqual(words(build(once)), words(build(source)))
  assert.match(words(build(source))[0], /^R&D a\/b &amp; H2O Costs \* rise_by 2\*3 & \[x\]$/)
})

test('pictures can travel inside the text, within a limit', () => {
  const bytes = build('# A\n\n![One](a.png)', { assets: { 'a.png': png(40, 20) } })
  assert.match(readPresentationAsMarkdown(bytes, { embedPictures: 100_000 }).markdown, /!\[One\]\[media\/image1\.png\][\s\S]*\n\[media\/image1\.png\]: data:image\/png;base64,/)
  const again = readPresentationAsMarkdown(build(readPresentationAsMarkdown(bytes, { embedPictures: 100_000 }).markdown))
  assert.deepEqual(Object.values(again.assets), [png(40, 20)], 'an embedded picture exports again')
  const limited = readPresentationAsMarkdown(bytes, { embedPictures: 10 })
  assert.match(limited.markdown, /!\[One\]\(media\/image1\.png\)/)
  assert.match(limited.dropped.join(), /1 picture that is too large/)
})

/** A slide as other tools write it: groups, inherited text, theme colours, unknown content and newer comments. */
const foreign = () => change(build('# Title\n\nBody'), files => {
  files['ppt/slides/slide1.xml'] = files['ppt/slides/slide1.xml'].replace(/<p:sp>[\s\S]*<\/p:sp>/, `
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Heading box"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="635000" y="381000"/><a:ext cx="6350000" cy="635000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="3200"/><a:t>Plain box as title</a:t></a:r></a:p></p:txBody></p:sp>
    <p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="1270000" y="2540000"/><a:ext cx="2540000" cy="1270000"/><a:chOff x="0" y="0"/><a:chExt cx="1270000" cy="635000"/></a:xfrm></p:grpSpPr>
      <p:sp><p:nvSpPr><p:cNvPr id="4" name="Arrow"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="635000" y="0"/><a:ext cx="635000" cy="635000"/></a:xfrm><a:prstGeom prst="rightArrow"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1200" b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>Next</a:t></a:r></a:p></p:txBody></p:sp>
    </p:grpSp>
    <p:sp><p:nvSpPr><p:cNvPr id="5" name="List"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="635000" y="4445000"/><a:ext cx="6350000" cy="1270000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:t>One</a:t></a:r></a:p><a:p><a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:t>Two</a:t></a:r></a:p></p:txBody></p:sp>
    <mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="p14"><p:contentPart xmlns:p14="x"/></mc:Choice><mc:Fallback/></mc:AlternateContent>
    <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="Diagram"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="7620000" y="1270000"/><a:ext cx="3810000" cy="2540000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId9"/></a:graphicData></a:graphic></p:graphicFrame>`)
  files['ppt/slides/slide1.xml'] = files['ppt/slides/slide1.xml'].replace('</p:clrMapOvr>', '</p:clrMapOvr><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p159="y" Requires="p159"><p:transition><p159:morph option="byObject"/></p:transition></mc:Choice><mc:Fallback><p:transition advTm="2500"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>')
  files['ppt/slides/_rels/slide1.xml.rels'] = files['ppt/slides/_rels/slide1.xml.rels'].replace('</Relationships>', '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/><Relationship Id="rId10" Type="http://schemas.microsoft.com/office/2018/10/relationships/comments" Target="../comments/modernComment_1.xml"/></Relationships>')
  files['ppt/diagrams/data1.xml'] = '<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt modelId="0" type="doc"/><dgm:pt modelId="1"><dgm:t><a:p><a:r><a:t>Plan</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="2"><dgm:t><a:p><a:r><a:t>Budget</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst><dgm:cxnLst><dgm:cxn modelId="8" srcId="0" destId="1" srcOrd="0"/><dgm:cxn modelId="9" srcId="1" destId="2" srcOrd="0"/></dgm:cxnLst></dgm:dataModel>'
  files['ppt/comments/modernComment_1.xml'] = '<p188:cmLst xmlns:p188="z" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p188:cm id="{1}" authorId="{A}" created="2026-05-01T09:00:00.000" status="resolved"><p188:replyLst><p188:reply id="{2}" authorId="{A}" created="2026-05-02T09:00:00.000"><p188:txBody><a:p><a:r><a:t>Done</a:t></a:r></a:p></p188:txBody></p188:reply></p188:replyLst><p188:txBody><a:p><a:r><a:t>Fix | this</a:t></a:r></a:p></p188:txBody></p188:cm></p188:cmLst>'
  files['ppt/authors.xml'] = '<p188:authorLst xmlns:p188="z"><p188:author id="{A}" name="Ben Tan"/></p188:authorLst>'
  files['ppt/_rels/presentation.xml.rels'] = files['ppt/_rels/presentation.xml.rels'].replace('</Relationships>', '<Relationship Id="rId99" Type="http://schemas.microsoft.com/office/2018/10/relationships/authors" Target="authors.xml"/></Relationships>')
})

test('files from other tools keep their words, places, colours and comments', () => {
  const file = openPresentation(foreign()), { deck, dropped } = readPresentation(file), [slide] = deck.slides, arrow = slide.elements.find(element => element.shape)
  assert.equal(slide.title, 'Plain box as title')
  assert.deepEqual([arrow.x, arrow.y, arrow.width, arrow.height, arrow.shape.preset, arrow.text, arrow.anchor], [200, 200, 100, 100, 'rightArrow', 'Next', 'middle'])
  assert.match(arrow.shape.fill, /^[\dA-F]{6}$/)
  assert.deepEqual(arrow.paragraphs[0].runs, [{ text: 'Next', bold: true, color: 'FF0000' }])
  assert.deepEqual([slide.settings.transition, slide.settings.advance], ['fade', 2.5])
  assert.deepEqual(slide.comments.map(({ author, text, date, resolved }) => [author, text, date, resolved]), [['Ben Tan', 'Fix | this', '2026-05-01T09:00:00Z', true], ['Ben Tan', 'Done', '2026-05-02T09:00:00Z', true]])
  assert.match(dropped.join('; '), /1 diagram kept as a list of its words/)
  const { markdown } = readPresentationAsMarkdown(file)
  for (const piece of ['# Plain box as title', '- Plan\n  - Budget', '1. One\n2. Two', '**Next**', 'text: Fix / this']) assert.ok(markdown.includes(piece), `${piece}\n${markdown}`)
  const svg = renderSlideDeckSvg(deck, 0)
  assert.match(svg, /<polygon points="200,225/)
  assert.doesNotMatch(svg, /NaN|undefined/)
  const again = openPresentation(buildPresentationArtifactFromDeck({ deck }).bytes)
  assert.deepEqual(checkPresentation(again), [])
  assert.deepEqual(readPresentation(again).deck.slides[0].elements.find(element => element.shape).shape, arrow.shape)
})

test('a chart this model cannot draw keeps its figures as a table', () => {
  const radar = change(build('# A\n\n```mermaid\nxychart-beta\n  x-axis [Speed, Cost]\n  line "Us" [4, 5]\n```'), files => { files['ppt/charts/chart1.xml'] = files['ppt/charts/chart1.xml'].replaceAll('c:lineChart', 'c:radarChart') })
  const { markdown, dropped } = readPresentationAsMarkdown(radar)
  assert.match(markdown, /\| Speed \| 4 \|\n\| Cost \| 5 \|/)
  assert.match(dropped.join(), /chart kept as a table/)
})

test('pages of another shape keep their size', () => {
  const standard = change(build('# A\n\nB'), files => { files['ppt/presentation.xml'] = files['ppt/presentation.xml'].replace('cx="12192000" cy="6858000"', 'cx="9144000" cy="6858000"') })
  const { deck } = readPresentation(openPresentation(standard))
  assert.deepEqual([deck.stageWidth, deck.stageHeight], [720, 540])
  assert.match(strFromU8(unzipSync(buildPresentationArtifactFromDeck({ deck }).bytes)['ppt/presentation.xml']), /<p:sldSz cx="9144000" cy="6858000"\/>/)
})

test('files that are not plain presentations are refused with a reason', () => {
  assert.throws(() => openPresentation(new Uint8Array([1, 2, 3])), /not a \.pptx/)
  assert.throws(() => openPresentation(new Uint8Array([0xd0, 0xcf, 0, 0])), /password or an older format/)
  assert.throws(() => openPresentation(change(build('# A'), files => { files['ppt/vbaProject.bin'] = 'x' })), /contains macros/)
  assert.throws(() => openPresentation(change(build('# A'), files => { files['ppt/slides/slide1.xml'] = '<!DOCTYPE x [<!ENTITY a "b">]><p:sld/>'; files['ppt/_rels/presentation.xml.rels'] = files['ppt/_rels/presentation.xml.rels'].replace(/slides\/slide1\.xml/, 'slides/none.xml') })), /has no part/)
})
