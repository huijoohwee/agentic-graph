import assert from 'node:assert/strict'
import test from 'node:test'

import { listMarkdownChanges, settleMarkdownChanges, trackMarkdownEdit } from '../dist/markdown/trackedChanges.js'

const by = { author: 'Ana "A" Lim', date: '2027-01-01T08:00:00Z' }, tags = ' data-author="Ana &quot;A&quot; Lim" datetime="2027-01-01T08:00:00Z"'
const track = (before, after) => trackMarkdownEdit(before, after).markdown

test('an edit becomes one change for each rewritten phrase, and formatting stays whole', () => {
  assert.equal(trackMarkdownEdit('Closes in March.', 'Closes in April.', by).markdown, `Closes in <del${tags}>March</del><ins${tags}>April</ins>.`)
  assert.equal(track('The quick brown fox runs', 'The slow red fox runs'), 'The <del>quick brown</del><ins>slow red</ins> fox runs')
  assert.equal(track('A **bold move** here', 'A **bold step** here'), 'A <del>**bold move**</del><ins>**bold step**</ins> here')
  assert.equal(track('## Old title', '## New title'), '## <del>Old</del><ins>New</ins> title')
  assert.equal(track('- one\n- two', '- one\n- two\n- three'), '- one\n- two\n- <ins>three</ins>')
  assert.equal(track('One.\n\nTwo.\n\nThree.', 'One.\n\nThree.'), 'One.\n\n<del>Two.</del>\n\nThree.')
  assert.equal(track('| A | B |\n| --- | --- |\n| 1 | 2 |', '| A | B |\n| --- | --- |\n| 1 | 3 |\n| 4 | 5 |'), '| A | B |\n| --- | --- |\n| 1 | <del>2</del><ins>3</ins> |\n| <ins>4</ins> | <ins>5</ins> |')
  assert.deepEqual(trackMarkdownEdit('same', 'same'), { markdown: 'same', changes: 0, untracked: 0 })
})

test('code, the header and comments change without marks, and the caller is told', () => {
  const result = trackMarkdownEdit('---\ntitle: A\n---\n\n```\nx = 1\n```', '---\ntitle: B\n---\n\n```\nx = 2\n```')
  assert.equal(result.markdown, '---\ntitle: B\n---\n\n```\nx = 2\n```')
  assert.deepEqual([result.changes, result.untracked], [0, 4])
  assert.deepEqual(listMarkdownChanges('`<ins>a</ins>`\n\n```\n<del>b</del>\n```'), [])
})

test('changes are listed with their line and settled one at a time', () => {
  const text = `Closes in <del${tags}>March</del><ins${tags}>April</ins>.\n\n- <ins>extra</ins>\n- kept`
  assert.deepEqual(listMarkdownChanges(text).map(({ kind, author, date, text: words, line }) => [kind, author, date, words, line]), [['delete', 'Ana "A" Lim', by.date, 'March', 1], ['insert', 'Ana "A" Lim', by.date, 'April', 1], ['insert', '', '', 'extra', 3]])
  assert.equal(settleMarkdownChanges(text, 'accept'), 'Closes in April.\n\n- extra\n- kept')
  assert.equal(settleMarkdownChanges(text, 'reject'), 'Closes in March.\n\n- kept')
  assert.equal(settleMarkdownChanges(text, 'reject', [2]), `Closes in <del${tags}>March</del><ins${tags}>April</ins>.\n\n- kept`)
  assert.equal(settleMarkdownChanges('| a |\n| --- |\n| <ins>b</ins> |', 'reject'), '| a |\n| --- |')
})

test('an edit on top of an earlier change keeps the earlier change', () => {
  const first = track('Pay 10 now', 'Pay 20 now')
  assert.equal(track(first, first.replace('now', 'later')), 'Pay <del>10</del><ins>20</ins> <del>now</del><ins>later</ins>')
  assert.equal(listMarkdownChanges(track(first, `${first} please`)).length, 3)
})

test('accepting gives the new text and rejecting gives the old one, whatever the edit', () => {
  let seed = 7
  const random = size => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed % size }, words = ['alpha', 'beta', 'gamma', '**bold**', '$5', '`code`', '[link](https://a.b)', 'x_y', '10%', 'end.']
  const line = () => ['', '', '# ', '- ', '> ', '1. '][random(6)] + Array.from({ length: 1 + random(6) }, () => words[random(words.length)]).join(' ')
  const tidy = text => text.replace(/[ \t]+/g, ' ').replace(/ $/gm, '').replace(/\n{2,}/g, '\n').trim()
  for (let round = 0; round < 400; round += 1) {
    const lines = Array.from({ length: 2 + random(6) }, line), next = [...lines]
    for (let edits = 1 + random(3); edits > 0; edits -= 1) {
      const at = random(next.length), kind = random(3)
      if (kind === 0) next.splice(at, 0, line())
      else if (kind === 1 && next.length > 1) next.splice(at, 1)
      else next[at] = next[at].replace(words[random(words.length)], words[random(words.length)])
    }
    const before = lines.join('\n\n'), after = next.join('\n\n'), marked = track(before, after)
    assert.equal(tidy(settleMarkdownChanges(marked, 'accept')), tidy(after), `accept\n${before}\n---\n${after}\n---\n${marked}`)
    assert.equal(tidy(settleMarkdownChanges(marked, 'reject')), tidy(before), `reject\n${before}\n---\n${after}\n---\n${marked}`)
  }
})
