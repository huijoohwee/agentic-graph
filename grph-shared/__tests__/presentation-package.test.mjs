import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import test from 'node:test'

import { OFFICE_THEME_COLORS, tokenColorToHex } from '../dist/office/officeTheme.js'
import { buildPresentationArtifactFromDeck, buildPresentationArtifactFromMarkdown, buildSlideDeckSpec, readSlideParagraphs } from '../dist/presentation/index.js'
import { buildPortableModule, PORTABLE_EXPORTS, portableModuleUrl } from '../src/presentation/portable/build.mjs'
import { build, mp4, png, shownText, TABLE, tableRows as rows, unpack } from './fixtures/presentation.mjs'

test('a Markdown table becomes a real table with its alignment', () => {
  const { slide } = build(['# Runway', ...TABLE])
  assert.deepEqual(rows(slide(1)), [['Measure', 'Base', 'Downside'], ['Runway', '9 months', '6 months'], ['A | B', '63%', '55%']])
  assert.ok(!shownText(slide(1)).some(text => /:?-{3,}|^\|/.test(text)), 'no pipe or separator text may remain')
  assert.match(slide(1), /<a:tblPr firstRow="1"/)
  assert.match(slide(1), /algn="r"[\s\S]*9 months/)
  assert.match(slide(1), /algn="ctr"[\s\S]*6 months/)
})

test('table headers set their own fill and text colour, so no viewer can hide them', () => {
  const [header, ...others] = build(['# Runway', ...TABLE]).slide(1).match(/<a:tr [\s\S]*?<\/a:tr>/g)
  assert.equal((header.match(/<a:rPr [^>]*b="1"[^>]*><a:solidFill><a:schemeClr val="lt1"\/>/g) || []).length, 3)
  assert.equal((header.match(/<a:tcPr anchor="ctr"><a:solidFill><a:schemeClr val="accent1"\/>/g) || []).length, 3)
  assert.ok(!others.join('').includes('val="lt1"'))
})

test('a metric label may contain a colon', () => {
  const { artifact, slide } = build(['# Cover', '---', '## Metrics', '- **LTV:CAC**: 3.1', '- **Runway**: 9 months'])
  assert.deepEqual(artifact.findings, [])
  assert.deepEqual(shownText(slide(2)).slice(1, 5), ['LTV:CAC', '3.1', 'Runway', '9 months'])
})

test('table cells lose only paired emphasis and link syntax', () => {
  const cells = ['**9 months**', '<5% to >3%', '2*3*4', 'net_new_revenue', '`code`', '[source](https://example.test/a)', '~~old~~ *new*', '- 5']
  const { slide } = build(['# Cells', '| Cell |', '| --- |', ...cells.map(cell => `| ${cell} |`)])
  assert.deepEqual(rows(slide(1)).slice(1).map(([cell]) => cell), ['9 months', '<5% to >3%', '2*3*4', 'net_new_revenue', 'code', 'source', 'old new', '- 5'])
})

test('no layout drops visible source text', () => {
  const metrics = Array.from({ length: 8 }, (_, index) => `- **Metric ${index + 1}**: value${index + 1}`)
  const { slide, artifact } = build([
    '# Cover', 'subtitle-text', '> cover-label', '---',
    '## Table slide', ...TABLE, '', 'after-table', '', '| Second | Table |', '| --- | --- |', '| second-cell | x |', '> table-label', '---',
    '## Metric slide', ...metrics, '> metric-label', '---',
    '## Mixed metrics', 'lead-line', '', '- **Price**: 12', 'tail-line', '---',
    'layout: two-cols', '---', '## Column table', 'column-text', '::right::', ...TABLE, '---',
    '## Code', 'before-code', '```js', 'const kept = true', '```', 'after-code',
  ])
  const all = artifact.slides.map((_, index) => shownText(slide(index + 1)).join('\n'))
  const expected = [
    ['Cover', 'subtitle-text', 'cover-label'],
    ['Table slide', '9 months', 'after-table', 'second-cell', 'table-label'],
    ['Metric slide', ...metrics.flatMap((_, index) => [`Metric ${index + 1}`, `value${index + 1}`]), 'metric-label'],
    ['Mixed metrics', 'lead-line', 'Price', ': 12', 'tail-line'],
    ['Column table', 'column-text', '9 months'],
    ['Code', 'before-code', 'const kept = true', 'after-code'],
  ]
  assert.equal(all.length, expected.length)
  expected.forEach((texts, index) => texts.forEach(text => assert.ok(all[index].includes(text), `slide ${index + 1} lost "${text}"`)))
  assert.equal((slide(2).match(/<a:tbl>/g) || []).length, 2)
})

test('nothing visible is lost and nothing private is shown, whatever the mix of forms', () => {
  let id = 0, seed = 11
  const random = count => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor(seed / 2_147_483_648 * count) }
  for (let round = 0; round < 150; round += 1) {
    const shown = [], hidden = []
    const v = () => { shown.push(`V${id += 1}x`); return shown.at(-1) }, p = () => { hidden.push(`P${id += 1}x`); return hidden.at(-1) }
    const forms = [
      () => `## ${v()}`, () => `### ${v()}`, () => `- ${v()}`, () => `  - ${v()}`, () => `1. ${v()}`, () => v(), () => `**${v()}** *${v()}* [${v()}](https://example.test/)`, () => `> ${v()}`, () => `> [!note] ${v()}`, () => '---', () => '::right::',
      () => `<!-- ${p()} -->`, () => `<!--\n${p()}\n---\n${p()}\n-->`, () => `${v()} <!-- ${p()} --> ${v()}`, () => `Notes: ${p()}`, () => `<!-- // ${p()} -->`,
      () => `<v-click>${v()}</v-click>`, () => `x <v-click>${v()}</v-click>`, () => `<v-clicks>\n\n- ${v()}\n- ${v()}\n\n</v-clicks>`, () => `| ${v()} | B |\n| --- | --- |\n| ${v()} | \`${v()}\` |`, () => `- **${v()}**: 12`,
      () => `\`\`\`mermaid\nxychart-beta\ntitle "${v()}"\nx-axis [${v()}, b]\nbar "${v()}" [1, 2]\n\`\`\``, () => `\`\`\`js\n${v()}\n---\n# ${v()}\n\`\`\``, () => `![${v()}](a.png)`, () => `text ![${v()}](a.png)`, () => `<video src="v.mp4" title="${v()}"></video>`,
      () => `<figure>\n<img src="a.png" alt="A">\n<figcaption>${v()}</figcaption>\n</figure>`, () => `${v()}\n===`, () => `---\nlayout: ${['cover', 'center', 'two-cols', 'default'][random(4)]}\n---`, () => `\`<!-- ${v()} -->\``,
    ]
    const source = Array.from({ length: 4 + random(20) }, () => forms[random(forms.length)]()).join('\n\n') + `\n\n---\n<!-- appendix -->\n<!-- comment | id: c-1 | author: A | text: ${p()} -->\n<!-- /appendix -->`
    if (shown.length === 0) continue
    const { files } = build(source, { assets: { 'a.png': png(), 'v.mp4': mp4() } })
    const visible = Object.entries(files).filter(([path]) => /^ppt\/(?:slides\/slide|charts\/chart)\d+\.xml$/.test(path)).map(([, xml]) => xml).join('')
    for (const text of shown) assert.ok(visible.includes(text), `lost ${text} from:\n${source}`)
    for (const text of hidden) assert.ok(!visible.includes(text), `showed ${text} from:\n${source}`)
  }
})

test('the file is a reusable template with named layouts and real placeholders', () => {
  const { files, slide } = build([
    '# Cover', 'subtitle', '---', '## Plan', '- one', '---', '## Two', 'left', '::right::', 'right', '---',
    '## Table', ...TABLE, '---', '## Metrics', '- **A**: 1', '- **B**: 2', '---', 'layout: center', '---', '## Thanks',
  ])
  const names = [1, 2, 3, 4, 5, 6].map(number => /<p:cSld name="([^"]+)"/.exec(files[`ppt/slideLayouts/slideLayout${number}.xml`])[1])
  assert.deepEqual(names, ['Title Slide', 'Title and Content', 'Two Content', 'Title and Table', 'Title and Metrics', 'Section Header'])
  const layoutOf = number => Number(/slideLayout(\d)\.xml/.exec(files[`ppt/slides/_rels/slide${number}.xml.rels`])[1])
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(layoutOf), [1, 2, 3, 4, 5, 6])
  assert.match(slide(1), /<p:ph type="ctrTitle"\/>/)
  assert.match(slide(2), /<p:ph type="title"\/>[\s\S]*<p:ph idx="1"\/>/)
  assert.match(slide(3), /<p:ph sz="half" idx="1"\/>[\s\S]*<p:ph sz="half" idx="2"\/>/)
  assert.match(slide(4), /<p:graphicFrame>[\s\S]*<p:ph type="tbl" idx="14"\/>/)
  assert.ok(!/<a:srgbClr|<a:latin/.test([1, 2, 3, 4, 5].map(slide).join('')), 'slides must inherit colour and type from the theme')
})

test('an owner that places its own elements gets them where it put them', () => {
  const text = 'Plain **lead**\n- first\n  - nested\n2. second\n• typed bullet\n# not a title'
  const paragraphs = readSlideParagraphs(text)
  assert.deepEqual(paragraphs.map(({ marker, level, ordinal }) => [marker, level, ordinal]), [['', 0, undefined], ['bullet', 0, undefined], ['bullet', 1, undefined], ['number', 0, 2], ['bullet', 0, undefined], ['', 0, undefined]])
  const deck = { stageWidth: 960, stageHeight: 540, slides: [{ index: 0, id: 'a', layout: 'content', title: 'Placed', speakerNotes: 'private', elements: [
    { id: 'a-title', kind: 'heading', x: 48, y: 40, width: 864, height: 64, fontSize: 28, text: 'Placed' },
    { id: 'a-metric', kind: 'metric', x: 48, y: 120, width: 200, height: 90, fontSize: 20, text: 'Revenue\n$1' },
    { id: 'a-body', kind: 'body', x: 100, y: 230, width: 400, height: 240, fontSize: 18, text, paragraphs },
    { id: 'a-side', kind: 'body', x: 520, y: 230, width: 392, height: 100, fontSize: 18, text: 'Second box' },
  ] }] }
  const artifact = buildPresentationArtifactFromDeck({ deck, title: 'Named' }), files = unpack(artifact.bytes), xml = files['ppt/slides/slide1.xml']
  assert.deepEqual(artifact.findings, [])
  assert.deepEqual(shownText(xml).slice(0, 6), ['Placed', 'Revenue', '$1', 'Plain ', 'lead', 'first'])
  for (const text of ['typed bullet', '# not a title', 'Second box']) assert.ok(shownText(xml).includes(text), text)
  for (const [x, y] of [[48, 40], [48, 120], [100, 230], [520, 230]]) assert.ok(xml.includes(`<a:off x="${x * 12_700}" y="${y * 12_700}"/>`), `${x},${y}`)
  assert.deepEqual(shownText(files['ppt/notesSlides/notesSlide1.xml']), ['private'])
  assert.match(files['docProps/core.xml'], /<dc:title>Named</)
  assert.throws(() => buildPresentationArtifactFromDeck({ deck: { ...deck, slides: [] } }), /one or more/)
  assert.throws(() => buildPresentationArtifactFromDeck({ deck: { ...deck, slides: Array(101).fill(deck.slides[0]) } }), /limited to 100/)
})

test('the portable module is current, stands alone and writes the same file', async () => {
  const committed = readFileSync(portableModuleUrl, 'utf8')
  assert.ok(committed === await buildPortableModule(), 'run node grph-shared/src/presentation/portable/build.mjs --write')
  assert.ok(committed.includes('Copyright (c)') && Buffer.byteLength(committed) < 200_000)
  const portable = await import(portableModuleUrl)
  assert.deepEqual(Object.keys(portable).sort(), [...PORTABLE_EXPORTS].sort())
  const markdown = ['# One', 'body', '<!-- note -->', '---', '## Two', ...TABLE, '---', '## Three', '```mermaid', 'pie', '"A" : 3', '"B" : 1', '```'].join('\n')
  const expected = buildPresentationArtifactFromMarkdown({ markdown }), actual = portable.buildPresentationArtifactFromDeck({ deck: portable.buildSlideDeckSpec(markdown) })
  assert.deepEqual(actual.bytes, expected.bytes)
  assert.deepEqual(portable.lintSlideDeck(actual.deck).findings, expected.findings)
  assert.match(portable.renderSlideDeckSvg(actual.deck, 1), /^<svg /)
})

test('a design token update reaches the theme without touching the portable module unless a slide colour changed', async () => {
  const profile = JSON.parse(readFileSync(new URL('../src/ui/design-runtime-profile.json', import.meta.url), 'utf8')), committed = readFileSync(portableModuleUrl, 'utf8')
  profile.values['--agentic-test-added'] = ['3px']
  profile.values['--agentic-font-sans'] = ['Example Sans']
  assert.ok(committed === await buildPortableModule(profile), 'other tokens must not be bundled')
  profile.values['--agentic-dashboard-primary'] = ['var(--agentic-test-colour)']
  profile.values['--agentic-test-colour'] = ['#123abc']
  assert.ok((await buildPortableModule(profile)).includes('#123abc'))
})

test('token colours convert to the plain hex that Office files need', () => {
  assert.equal(tokenColorToHex('light-dark(oklch(48% 0.12 237), oklch(77% 0.14 237))'), '006598')
  assert.equal(tokenColorToHex('light-dark(#d8dee8, #334155)'), 'D8DEE8')
  assert.equal(tokenColorToHex('oklch(100% 0 0)'), 'FFFFFF')
  assert.equal(tokenColorToHex('oklch(0% 0 0)'), '000000')
  for (const value of ['', 'var(--agentic-missing)', 'oklch(50% 0.1 20 / 0.5)', '3px']) assert.throws(() => tokenColorToHex(value), /theme colour/)
})

test('speaker notes go to the notes page and never onto the slide', () => {
  const { files, slide } = build(['# One', 'body', '<!--', 'say this & that', '-->', '---', '# Two', 'body'])
  assert.deepEqual(shownText(files['ppt/notesSlides/notesSlide1.xml']), ['say this & that'])
  assert.ok(!slide(1).includes('say this'))
  assert.ok(!files['ppt/slides/_rels/slide2.xml.rels'].includes('notesSlide'))
  assert.match(files['ppt/presentation.xml'], /<p:notesMasterIdLst>/)
  const plain = build('# One\nbody').files
  assert.ok(!Object.keys(plain).some(path => /notes(Slide|Master)/.test(path)))
})

test('a joined revision stamps every slide, and nothing is stamped without one', () => {
  const stamped = build(['---', 'continuity_id: "SAMPLE-VENTURE"', "version: '0.1.0'", '---', '# One', 'body', '---', '# Two', 'body'])
  for (const number of [1, 2]) {
    assert.ok(shownText(stamped.slide(number)).includes('SAMPLE-VENTURE@0.1.0'))
    assert.match(stamped.slide(number), /<a:fld id="\{[^}]+\}" type="slidenum">/)
  }
  assert.ok(!/type="ftr"/.test(build('# One\nbody').slide(1)))
  assert.ok(!/type="ftr"/.test(build(['---', 'continuity_id: X', '---', '# One', 'body']).slide(1)))
})

test('the theme uses the shared design tokens and stays readable', () => {
  const css = readFileSync(new URL('../../canvas/src/styles/shared-ui-profile.css', import.meta.url), 'utf8')
  const toHex = (lightness, chroma, hue) => {
    const a = chroma * Math.cos(hue * Math.PI / 180), b = chroma * Math.sin(hue * Math.PI / 180), light = lightness / 100
    const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3
    const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3
    const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
      .map(value => Math.round(Math.min(1, Math.max(0, value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()
  }
  const luminance = hex => [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(value => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
  for (const [slot, { token, hex }] of Object.entries(OFFICE_THEME_COLORS)) {
    const match = new RegExp(`${token}: light-dark\\(oklch\\(([\\d.]+)% ([\\d.]+) ([\\d.]+)\\)`).exec(css)
    assert.ok(match, `${token} is missing from the shared profile`)
    assert.equal(hex, toHex(...match.slice(1).map(Number)), `${slot} drifted from ${token}`)
    if (slot !== 'lt2') assert.ok(1.05 / (luminance(hex) + 0.05) >= 4.5, `${slot} is too light for text on white`)
  }
  const theme = build('# One\nbody').files['ppt/theme/theme1.xml']
  for (const [slot, { hex }] of Object.entries(OFFICE_THEME_COLORS)) assert.ok(theme.includes(`<a:${slot}><a:srgbClr val="${hex}"/></a:${slot}>`), slot)
  const font = /<a:minorFont><a:latin typeface="([^"]+)"/.exec(theme)[1]
  assert.ok(/--agentic-font-sans: ([^;]+);/.exec(css)[1].split(',').map(name => name.trim()).includes(font), `${font} is not in the shared font stack`)
})

test('layout findings travel with the file', () => {
  assert.deepEqual(build(['# Cover', 'subtitle', '---', '## Table', ...TABLE, '> forecast']).artifact.findings, [])
  const crowded = build(['## Crowded', ...Array.from({ length: 30 }, (_, index) => `- line ${index}`)]).artifact.findings
  assert.ok(crowded.some(finding => finding.code === 'text_overflow') && crowded.some(finding => finding.code === 'dense_bullets'))
})

test('every part is declared, every relationship resolves and ids are valid', () => {
  const { files } = build(['---', 'continuity_id: X', 'version: 1.0.0', 'transition: fade', '---', '# Cover', 'subtitle', '<!-- note -->', '---', '## Table', ...TABLE, '---', '## Metrics', '- **A**: 1', '- **B**: 2', '---',
    '## Chart', '```mermaid', 'pie', '"A" : 1', '"B" : 2', '```', '---', '## Media', '![Alt](a.png)', '<video src="b.mp4" title="Clip"></video>', '[link](https://example.test/?a=1&b=2)', '`@comment:c-1`x`@comment:c-1`', '---',
    '<!-- appendix -->', '<!-- comment | id: c-1 | author: A | text: t -->', '<!-- /comment -->', '<!-- /appendix -->'], { assets: { 'a.png': png(), 'b.mp4': mp4() }, includeComments: true })
  const types = files['[Content_Types].xml']
  for (const path of Object.keys(files).filter(name => name !== '[Content_Types].xml' && !name.endsWith('.rels')))
    assert.ok(path.endsWith('.xml') ? types.includes(`PartName="/${path}"`) : types.includes(`Extension="${path.split('.').pop()}"`), `${path} has no content type`)
  const targeted = new Set()
  for (const [path, xml] of Object.entries(files).filter(([name]) => name.endsWith('.rels'))) {
    const base = posix.dirname(posix.dirname(path)), source = files[posix.join(base, posix.basename(path, '.rels'))] ?? ''
    const entries = [...xml.matchAll(/<Relationship Id="([^"]+)" Type="[^"]+" Target="([^"]+)"( TargetMode="External")?\/>/g)]
    assert.equal(new Set(entries.map(entry => entry[1])).size, (xml.match(/<Relationship /g) || []).length, `${path} repeats an id`)
    for (const [, , target, external] of entries) {
      if (external) { assert.match(target, /^https:/); continue }
      assert.ok(files[posix.join(base, target)], `${path} points at missing ${target}`)
      targeted.add(posix.join(base, target))
    }
    for (const [, id] of source.matchAll(/ r:(?:id|embed|link)="(rId[^"]+)"/g)) assert.ok(entries.some(entry => entry[1] === id), `${path} lacks ${id}`)
  }
  for (const path of Object.keys(files).filter(name => name !== '[Content_Types].xml' && !name.endsWith('.rels'))) assert.ok(targeted.has(path), `${path} is unreachable`)
  for (const [path, xml] of Object.entries(files).filter(([name]) => /slides\/slide|slideLayouts\/slideLayout|slideMasters\/slideMaster/.test(name) && name.endsWith('.xml'))) {
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map(match => match[1])
    assert.equal(new Set(ids).size, ids.length, `${path} repeats a shape id`)
  }
  const layoutIds = [...files['ppt/slideMasters/slideMaster1.xml'].matchAll(/<p:sldLayoutId id="(\d+)"/g)].map(match => Number(match[1]))
  assert.equal(layoutIds.length, 6)
  assert.ok(new Set([...layoutIds, 2147483648]).size === 7 && layoutIds.every(id => id > 2147483648), 'layout ids must be unique and in the reserved range')
})

test('equal input gives equal bytes', () => {
  const lines = ['# A', '![Alt](a.png)', '---', '## B', '```mermaid', 'pie', '"A" : 1', '```'], options = { assets: { 'a.png': png() } }
  assert.deepEqual(build(lines, options).artifact.bytes, build(lines, options).artifact.bytes)
})
