import assert from 'node:assert/strict'
import test from 'node:test'

import { build, shownText } from './fixtures/presentation.mjs'

const deck = ['# Cover', 'x', '---', '## Growth', 'It is `@comment:c-001`strong`@comment:c-001` and `@comment:c-002`steady`@comment:c-002`.', '`@comment:c-003`Closed`@comment:c-003`', '---', '<!-- appendix -->',
  '<!-- comment | id: c-001 | author: A. Hui | text: Check <this> & that. -->', '<!-- /comment -->', '<!-- comment | id: c-002 | author: TODO | text: Which month? -->', '<!-- /comment -->',
  '<!-- comment | id: c-003 | author: B. Tan | text: Done. | resolved: true -->', '<!-- /comment -->', '<!-- /appendix -->']

test('review comments stay out of the file unless asked for, and the omission is reported', () => {
  const { files, codes, artifact } = build(deck)
  assert.ok(!Object.keys(files).some(path => /comment/i.test(path)))
  assert.deepEqual(codes, ['comments_left_out'])
  assert.match(artifact.findings[0].message, /^2 open review comments were left out/)
  assert.ok(!Object.values(files).some(part => typeof part === 'string' && /Check|Which month|@comment|c-001/.test(part)), 'no trace may remain')
})

test('included comments sit on their slide with their author, and resolved ones stay out', () => {
  const { files, slide, rels, codes } = build(deck, { includeComments: true })
  assert.deepEqual(codes, [])
  assert.ok(!files['ppt/comments/comment1.xml'])
  const xml = files['ppt/comments/comment2.xml']
  assert.deepEqual([...xml.matchAll(/<p:text>([^<]*)<\/p:text>/g)].map(match => match[1]), ['Check &lt;this&gt; &amp; that.', 'Which month?'])
  assert.match(files['ppt/commentAuthors.xml'], /<p:cmAuthor id="0" name="A\. Hui" initials="AH" lastIdx="1" clrIdx="0"\/><p:cmAuthor id="1" name="Reviewer" initials="R" lastIdx="1" clrIdx="1"\/>/)
  assert.match(rels(2), /relationships\/comments" Target="\.\.\/comments\/comment2\.xml"/)
  assert.deepEqual(shownText(slide(2)).slice(1, 3), ['It is strong and steady. Closed', '2'])
})
