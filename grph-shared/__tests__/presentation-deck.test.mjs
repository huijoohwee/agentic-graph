import assert from 'node:assert/strict'
import test from 'node:test'

import { buildSlideDeckSpec, lintSlideDeck, renderSlideDeckSvg } from '../dist/presentation/index.js'
import { build, shownText, TABLE } from './fixtures/presentation.mjs'

const spec = (lines, options) => buildSlideDeckSpec(Array.isArray(lines) ? lines.join('\n') : lines, options)
const codes = lines => lintSlideDeck(spec(lines)).findings.map(finding => finding.code)

test('layout names and content choose the slide layout', () => {
  const deck = spec(['---', 'title: T', '---', '# Cover', 'For {{Audience}}', '> Confidential', '<!-- Open with milestones. -->', '---', '## Metrics', '- **Net Revenue**: {{Net}}', '- **Margin**: 71.2%', '---',
    '## Priorities', '- one', '::right::', '- two', '---', '## Regions', ...TABLE, '- after', '---', '## Roadmap', '- finish', '---', 'layout: center', '---', '## Thanks'], { variables: { Audience: 'the board', Net: '$14.7M' } })
  assert.deepEqual(deck.slides.map(slide => slide.layout), ['title', 'metrics-grid', 'two-column', 'table-spotlight', 'content', 'section'])
  assert.equal(deck.slides[0].speakerNotes, 'Open with milestones.')
  assert.ok(deck.slides[0].elements.some(element => element.text === 'For the board'))
  assert.ok(deck.slides[1].elements.some(element => element.text === 'Net Revenue\n$14.7M'))
  assert.deepEqual(lintSlideDeck(deck).findings, [])
})

test('source lines join into paragraphs the way the screen joins them', () => {
  const body = spec(['## A', 'one', 'two', '', 'three  ', 'four', '- item', '  goes on', '  - nested', '3. third', '- [x] done']).slides[0].elements[1]
  assert.deepEqual(body.text.split('\n'), ['one two', 'three', 'four', '• item goes on', '• nested', '3. third', '• ☑ done'])
  assert.deepEqual(body.paragraphs.map(paragraph => [paragraph.marker, paragraph.level]), [['', 0], ['', 0], ['', 0], ['bullet', 0], ['bullet', 1], ['number', 0], ['bullet', 0]])
})

test('text keeps its styling and links in the file', () => {
  assert.match(build(['## A', 'x', '', 'H~2~O and x^2^ but ~5% to ~9% and 2^3']).slide(1), /baseline="-25000" dirty="0"\/><a:t>2<[\s\S]*baseline="30000" dirty="0"\/><a:t>2<[\s\S]*but ~5% to ~9% and 2\^3/)
  const { slide, rels } = build(['## A', 'a **bold** *italic* `code` ~~old~~ [site](https://example.test/?a=1&b=2) <br> <b>tag</b>', '1. one', '   - deep'])
  const xml = slide(1)
  assert.match(xml, /<a:rPr lang="en-US" b="1" dirty="0"\/><a:t>bold/)
  assert.match(xml, /i="1" dirty="0"\/><a:t>italic/)
  assert.match(xml, /<a:latin typeface="Courier New"\/>[^>]*<a:cs[^>]*\/><\/a:rPr><a:t>code/)
  assert.match(xml, /strike="sngStrike" dirty="0"\/><a:t>old/)
  assert.match(xml, /<a:hlinkClick r:id="rId2"\/><\/a:rPr><a:t>site/)
  assert.match(rels(1), /Target="https:\/\/example\.test\/\?a=1&amp;b=2" TargetMode="External"/)
  assert.match(xml, /<a:buAutoNum type="arabicPeriod"\/>/)
  assert.match(xml, /<a:pPr lvl="1"\/>/)
})

test('footnotes and references land on the slide that cites them', () => {
  const { slide, artifact } = build(['# A', 'x', '---', '## B', 'Growth is 63%[^1], see [model][m].', '---', '## C', 'no note', '---', '[^1]: Model, row 14.', '[m]: https://example.test/m'])
  assert.equal(artifact.slides.length, 3)
  assert.deepEqual(shownText(slide(2)).slice(1), ['Growth is 63%[1], see ', 'model', '.', '[1] Model, row 14.', '2'])
  assert.ok(!shownText(slide(3)).join('').includes('row 14'))
})

test('backgrounds are exported and dark ones switch the text to light', () => {
  const { slide, codes: found } = build(["---", "background: '#ffffff'", '---', '## A', '---', "background: '#14213d'", '---', '## B', '---', "background: 'linear-gradient(to right, #000 0%, rgb(0, 0, 80) 100%)'", '---', '## C', '---', 'background: radial-gradient(red, blue)', '---', '## D'])
  assert.match(slide(1), /<p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"\/>[\s\S]*<a:masterClrMapping\/>/)
  assert.match(slide(2), /<a:srgbClr val="14213D"\/>[\s\S]*<a:overrideClrMapping bg1="dk1" tx1="lt1"/)
  assert.match(slide(3), /<a:gs pos="0"><a:srgbClr val="000000"\/><\/a:gs><a:gs pos="100000"><a:srgbClr val="000050"\/><\/a:gs><\/a:gsLst><a:lin ang="0" scaled="0"\/>/)
  assert.deepEqual(found, ['background_not_exported'])
})

test('retired syntax and unknown layouts are reported, not obeyed', () => {
  assert.deepEqual(codes(['# A', 'x', '---', '<!-- layout: two-column -->', '## B [layout: title]', 'one', '<!-- column -->', 'two', 'Notes: quiet']), ['retired_syntax', 'retired_syntax', 'retired_syntax', 'retired_syntax'])
  assert.deepEqual(codes(['# A', 'x', '---', 'layout: image-right', '---', '## B', 'x']), ['unknown_layout'])
  assert.deepEqual(codes(['# A', 'x', '---', '- only a bullet']), ['missing_title'])
})

test('limits name the line or slide that breaks them', () => {
  assert.throws(() => spec(['# A', 'x'.repeat(5_000)]), /line 2 is longer than 4096 characters/)
  assert.throws(() => spec(Array.from({ length: 101 }, (_, index) => [`## ${index}`, 'x', '---']).flat()), /101 slides, limit 100/)
  assert.throws(() => spec(['# A', ...Array.from({ length: 201 }, () => '- x')]), /slide 1 has more than 200 lines/)
  assert.throws(() => spec('x'.repeat(256_001)), /256001 characters/)
  assert.throws(() => build('   '), /one or more bounded slides/)
})

test('the preview draws every kind of content without scripts, styles or fixed colours', () => {
  const deck = spec(['---', 'continuity_id: X', 'version: 1.0.0', '---', '# A & <b>', '- x', '---', '## T', '| A | B |', '| --- | --- |', '| <script>alert(1)</script> | y |', '---', '## C', '```mermaid', 'xychart-beta', 'title "R"', 'x-axis [a, b]', 'bar [1, 2]', 'line [2, 1]', '```', '---', '## P', '```mermaid', 'pie', '"a" : 1', '"b" : 3', '```', '---', '## M', '![Alt](a.png)', '---', '## N', '- **A**: 1', '- **B**: 2'])
  const all = deck.slides.map((_, index) => renderSlideDeckSvg(deck, index))
  for (const svg of all) {
    assert.match(svg, /^<svg\s[^>]*viewBox="0 0 960 540"/)
    assert.match(svg, /var\(--agentic-panel-background, Canvas\)/)
    assert.doesNotMatch(svg, /#[0-9a-fA-F]{3,8}\b|<style[\s>]|\bstyle=|<script[\s>]|NaN|undefined/)
  }
  assert.match(all[0], /X@1\.0\.0[\s\S]*1 \/ 6/)
  assert.match(all[1], /alert\(1\)/)
  assert.match(all[2], /<rect [^>]*fill="var\(--agentic-dashboard-primary[\s\S]*<polyline/)
  assert.equal((all[3].match(/<path d="M[\d. ]+L/g) || []).length, 2)
  assert.match(all[4], /Picture: Alt/)
})

test('lintSlideDeck detects off_stage, element_overlap, text_overflow, dense_bullets, and empty_slide', () => {
  const emptySpec = buildSlideDeckSpec('   ')
  const emptyLint = lintSlideDeck(emptySpec)
  assert.equal(emptyLint.ok, false)
  assert.ok(emptyLint.findings.some(f => f.code === 'empty_slide'))

  const denseMarkdown = [
    '# Overloaded Slide',
    '- Bullet 1',
    '- Bullet 2',
    '- Bullet 3',
    '- Bullet 4',
    '- Bullet 5',
    '- Bullet 6',
    '- Bullet 7',
    '- Bullet 8',
  ].join('\n')
  const denseLint = lintSlideDeck(buildSlideDeckSpec(denseMarkdown))
  assert.equal(denseLint.ok, false)
  assert.ok(denseLint.findings.some(f => f.code === 'dense_bullets' && f.slideIndex === 0))

  const syntheticDeck = {
    stageWidth: 960,
    stageHeight: 540,
    slides: [
      {
        index: 0,
        id: 'slide-1',
        layout: 'content',
        title: 'Synthetic Defect Matrix',
        speakerNotes: '',
        elements: [
          {
            id: 'off-stage-box',
            kind: 'heading',
            x: 820,
            y: 24,
            width: 200,
            height: 60,
            text: 'Clipped Heading',
            fontSize: 28,
          },
          {
            id: 'overlap-a',
            kind: 'body',
            x: 60,
            y: 140,
            width: 300,
            height: 120,
            text: '• First box',
            fontSize: 18,
          },
          {
            id: 'overlap-b',
            kind: 'body',
            x: 350,
            y: 150,
            width: 300,
            height: 120,
            text: '• Intersects overlap-a by 10px horizontally',
            fontSize: 18,
          },
          {
            id: 'kissing-edge-ok',
            kind: 'metric',
            x: 649,
            y: 150,
            width: 200,
            height: 120,
            text: '1px boundary touch allowed',
            fontSize: 16,
          },
          {
            id: 'overflow-box',
            kind: 'body',
            x: 60,
            y: 320,
            width: 220,
            height: 36,
            text: 'This paragraph is deliberately far too long to fit inside a tiny thirty-six pixel tall container without overflowing vertically.',
            fontSize: 18,
          },
        ],
      },
      {
        index: 1,
        id: 'slide-2',
        layout: 'content',
        title: '',
        speakerNotes: 'Speaker note only',
        elements: [
          {
            id: 'footer-note-only',
            kind: 'note',
            x: 56,
            y: 440,
            width: 400,
            height: 48,
            text: 'Non-content annotation',
            fontSize: 14,
          },
        ],
      },
    ],
  }

  const report = lintSlideDeck(syntheticDeck)
  assert.equal(report.ok, false)
  const codes = new Set(report.findings.map(finding => finding.code))
  assert.ok(codes.has('off_stage'))
  assert.ok(codes.has('element_overlap'))
  assert.ok(codes.has('text_overflow'))
  assert.ok(codes.has('empty_slide'))
  assert.equal(
    report.findings.some(f => f.code === 'element_overlap' && f.elementId === 'kissing-edge-ok'),
    false,
    '1px boundary touch must not be flagged as element_overlap',
  )
})
