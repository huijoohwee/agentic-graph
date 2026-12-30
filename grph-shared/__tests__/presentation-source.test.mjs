import assert from 'node:assert/strict'
import test from 'node:test'

import { splitSlideSource } from '../dist/presentation/slideSource.js'
import { readRevisionStamp, readSlideSettings, resolveSlideTransition } from '../dist/presentation/slideSettings.js'
import { inlineText, parseInlineRuns } from '../dist/markdown/inlineRuns.js'

const deck = (lines, options) => splitSlideSource(Array.isArray(lines) ? lines.join('\n') : lines, options)
const visible = slide => slide.text.split('\n').filter(line => line.trim())
const texts = (lines, options) => deck(lines, options).slides.map(visible)

test('only a line of exactly three dashes starts a slide', () => {
  assert.deepEqual(texts(['# A', 'x', '## B', 'y', '---', '# C']), [['# A', 'x', '## B', 'y'], ['# C']])
  assert.deepEqual(texts(['# A', '-----', 'b', '---', 'c']), [['# A', '-----', 'b'], ['c']])
  assert.deepEqual(texts(['# A', '***', 'b', '---', 'c']), [['# A', '***', 'b'], ['c']])
})

test('a document without breaks uses its top headings, and callers can turn that off', () => {
  assert.deepEqual(texts(['# A', 'x', '## B', 'y', '### C', 'z']), [['# A', 'x'], ['## B', 'y', '### C', 'z']])
  assert.deepEqual(texts(['lead', '## B', 'y']), [['lead'], ['## B', 'y']])
  assert.equal(deck(['# A', 'x', '## B'], { headingSlides: false }).slides.length, 1)
  assert.deepEqual(texts('plain text'), [['plain text']])
  assert.equal(deck('').slides.length, 1)
})

test('breaks and headings inside code or comments are ignored', () => {
  assert.equal(deck(['# A', '```yaml', '---', 'a: 1', '---', '```', '---', '# B']).slides.length, 2)
  assert.equal(deck(['# A', '````md', '```', '---', '```', '````', '---', '# B']).slides.length, 2)
  assert.equal(deck(['# A', '~~~', '```', '---', '~~~', '---', '# B']).slides.length, 2)
  assert.equal(deck(['# A', '<!--', 'first', '---', 'second', '-->', '---', '# B']).slides.length, 2)
  assert.equal(deck(['Write `<!--` to open', '---', 'then `-->` to close']).slides.length, 2)
})

test('empty slides are dropped and a leading break is not front matter', () => {
  assert.deepEqual(texts(['# A', '---', '', '---', '# B', '---', '']), [['# A'], ['# B']])
  assert.deepEqual(texts(['---', '# First', 'Body', '---', '# Second']), [['# First', 'Body'], ['# Second']])
})

test('front matter may be long and may hold comments', () => {
  const long = Array.from({ length: 300 }, (_, index) => `key_${index}: value`)
  assert.deepEqual(texts(['---', ...long, '# a comment', 'nested:', '  child: 1', '---', '# A']), [['# A']])
  assert.equal(deck(['---', 'title: T', '---', '# A']).frontmatter, 'title: T')
})

for (const [form, lines] of [
  ['one block after the break', ['# A', '---', 'layout: center', 'transition: zoom', '---', '# B', 'body']],
  ['a fenced block after the break', ['# A', '---', '---', 'layout: center', 'transition: zoom', '---', '# B', 'body']],
  ['a block with blank lines', ['# A', '', '---', '', 'layout: center', 'transition: zoom', '', '---', '', '# B', 'body']],
]) test(`slide settings work as ${form} and never show`, () => {
  const { slides } = deck(lines)
  assert.equal(slides.length, 2)
  assert.deepEqual(visible(slides[1]), ['# B', 'body'])
  const settings = readSlideSettings('', slides[1].settings, 1)
  assert.equal(settings.layout, 'center')
  assert.equal(settings.transition, 'zoom')
})

test('slide text keeps its line numbers', () => {
  const lines = ['# A', '---', 'layout: two-cols', '---', '# B', 'left', '<!-- note', 'more -->', '::right::', 'right']
  const slide = deck(lines).slides[1]
  assert.equal(slide.startLine, 3)
  assert.equal(slide.endLine, 10)
  slide.text.split('\n').forEach((line, index) => { if (line) assert.equal(line, lines[slide.startLine - 1 + index]) })
  assert.equal(slide.text.split('\n').length, slide.endLine - slide.startLine + 1)
})

test('short text that looks like a setting stays a slide', () => {
  assert.deepEqual(texts(['# A', '---', 'Price: 12', '---', '# B']), [['# A'], ['Price: 12'], ['# B']])
  assert.deepEqual(texts(['# A', '---', 'date: 1 May', '---', '# B']), [['# A'], ['date: 1 May'], ['# B']])
})

test('every comment form is private, and only real notes become notes', () => {
  const slide = deck(['# A', 'shown <!-- hidden --> text', '<!-- one line -->', '<!--', 'two', 'lines', '-->', '<!-- notes: prefixed -->', '<!-- // author reminder -->',
    '<!-- layout: two-column -->', '<!-- column -->', '<!-- _class: lead -->', '`<!-- code -->`']).slides[0]
  assert.deepEqual(visible(slide), ['# A', 'shown  text', '`<!-- code -->`'])
  assert.equal(slide.notes, 'one line\n\ntwo\nlines\n\nprefixed')
  assert.deepEqual(slide.retired, ['<!-- layout: two-column -->', '<!-- column -->', '<!-- _class: lead -->'])
})

test('several comments on one line are all removed', () => {
  const slide = deck(['# A', '<!-- one --><!-- two -->', 'x <!-- a --> y <!-- b --> z <!-- c', 'd --> end', '```', '```']).slides[0]
  assert.deepEqual(visible(slide), ['# A', 'x  y  z  end', '```', '```'])
  assert.equal(slide.notes, 'one\n\ntwo')
})

test('hostile lines are read in bounded time', () => {
  for (const unit of ['*', '[', '![', '`', '``a', '<', '<!-- a -->', '<!--', '<v-click ', '<a class="', '[^1]', '|', '~a', '{{a', '==']) {
    const started = performance.now()
    deck(['# T', ...Array.from({ length: 10 }, () => unit.repeat(Math.floor(4_000 / unit.length)))])
    parseInlineRuns(unit.repeat(Math.floor(4_000 / unit.length)), { html: 'strip' })
    assert.ok(performance.now() - started < 2_000, `"${unit}" is too slow`)
  }
})

test('a spoken-notes line stays private and is reported for replacement', () => {
  const slide = deck(['# A', 'Notes: keep this quiet', 'Speaker notes: and this', 'Note: prices exclude tax']).slides[0]
  assert.deepEqual(visible(slide), ['# A', 'Note: prices exclude tax'])
  assert.equal(slide.notes, 'keep this quiet\n\nand this')
  assert.deepEqual(slide.retired, ['Notes:', 'Speaker notes:'])
})

test('review comments attach to the slide that anchors them, and the appendix is not a slide', () => {
  const { slides, unplacedComments } = deck(['# A', 'x', '---', '# B', 'Growth is `@comment:c-001`strong`@comment:c-001`.', '---', '<!-- appendix -->', '',
    '<!-- comment | id: c-001 | author: A. Hui | text: Check this. -->', '<!-- /comment -->', '<!-- comment | id: c-002 | author: B | text: Lost. | resolved: true -->', '<!-- /comment -->', '', '<!-- /appendix -->'])
  assert.equal(slides.length, 2)
  assert.deepEqual(slides[1].comments, [{ id: 'c-001', author: 'A. Hui', text: 'Check this.', resolved: false }])
  assert.deepEqual(unplacedComments.map(comment => comment.id), ['c-002'])
  assert.ok(slides.every(slide => slide.notes === ''))
})

test('definitions belong to the document, not to a slide', () => {
  const { slides, definitions } = deck(['# A', 'See[^1] and [site][x].', '---', '# B', '---', '[^1]: The source.', '[x]: https://example.test/'])
  assert.equal(slides.length, 2)
  assert.deepEqual(definitions, { '^1': 'The source.', x: 'https://example.test/' })
})

test('click steps are numbered once across the slide', () => {
  const slide = deck(['# A', '<v-click>one</v-click>', '', '<v-click>two</v-click>', '<v-clicks>', '', '- a', '- b', '', '</v-clicks>', '<p class="fragment">last</p>', '<v-mark color="red">mark</v-mark>', '```', '<v-click>code</v-click>', '```']).slides[0]
  assert.equal(slide.clickSteps, 5)
  assert.match(slide.text, /<v-click at="1">one/)
  assert.match(slide.text, /<v-click at="2">two/)
  assert.match(slide.text, /<v-clicks at="3">/)
  assert.match(slide.text, /<p data-fragment-index="5" class="fragment">last/)
  assert.match(slide.text, /<v-mark color="red">mark/)
  assert.match(slide.text, /```\n<v-click>code/)
  assert.equal(deck(['# A', '<v-click at="4">x</v-click>', '<v-click>y</v-click>']).slides[0].clickSteps, 5)
})

test('settings resolve over deck defaults', () => {
  assert.equal(readSlideSettings('layout: cover\ntransition: fade', '', 0).layout, 'cover')
  assert.equal(readSlideSettings('layout: cover\ntransition: fade', '', 1).layout, 'default')
  assert.equal(readSlideSettings('layout: cover\ntransition: fade', 'transition: none', 1).transition, 'none')
  assert.equal(readSlideSettings('', 'layout: image-right', 1).unknownLayout, 'image-right')
  assert.equal(readSlideSettings('authors:\n  - A. Hui\n  - B. Tan\nmeeting: Board', '', 0).footer, 'A. Hui, B. Tan · Board')
  assert.equal(readSlideSettings("background: '#1a1a2e'", '', 0).background, '#1a1a2e')
  assert.equal(readSlideSettings('fragments:\n  enabled: true', 'fragments: false', 1).steps, false)
  assert.equal(resolveSlideTransition('spin'), 'fade')
  assert.equal(resolveSlideTransition(undefined), 'none')
  assert.equal(readRevisionStamp('continuity_id: "X"\nversion: 1.0.0'), 'X@1.0.0')
  assert.equal(readRevisionStamp('continuity_id: X'), '')
})

test('inline styling keeps data intact and links only safe addresses', () => {
  const plain = value => inlineText(parseInlineRuns(value, { html: 'strip' }))
  assert.deepEqual(parseInlineRuns('a **b** *c* `d` ~~e~~'), [{ text: 'a ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'c', italic: true }, { text: ' ' }, { text: 'd', code: true }, { text: ' ' }, { text: 'e', strike: true }])
  for (const value of ['<5% to >3%', '2*3*4', 'net_new_revenue', '$$x_1 + y_1$$', '3 * 4 * 5']) assert.equal(plain(value), value)
  assert.equal(plain('<b>bold</b> <br> \\*kept\\*'), 'bold \n *kept*')
  assert.deepEqual(parseInlineRuns('[docs](https://example.test/a_b "T") here').map(run => [run.text, run.href]), [['docs', 'https://example.test/a_b'], [' here', undefined]])
  assert.ok(parseInlineRuns('[x](javascript:alert(1)) [y](file:///etc/passwd)').every(run => !run.href))
  assert.deepEqual(parseInlineRuns('see https://example.test/a.').map(run => [run.text, run.href]), [['see ', undefined], ['https://example.test/a', 'https://example.test/a'], ['.', undefined]])
  assert.equal(plain('`@comment:c-1`text`@comment:c-1` `#1A2B3C:red`'), 'text red')
})
