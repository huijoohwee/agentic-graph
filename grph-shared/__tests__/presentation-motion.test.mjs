import assert from 'node:assert/strict'
import test from 'node:test'

import { build, shownText } from './fixtures/presentation.mjs'

const transition = xml => /<p:transition spd="fast">(<[^>]+>)<\/p:transition>/.exec(xml)?.[1]

test('every on-screen transition has the same movement in the file', () => {
  const names = ['none', 'fade', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'zoom', 'spin']
  const { slide } = build(names.flatMap(name => ['---', `transition: ${name}`, '---', `## ${name}`]).slice(1))
  assert.deepEqual(names.map((_, index) => transition(slide(index + 1))), [undefined, '<p:fade/>', '<p:push dir="l"/>', '<p:push dir="r"/>', '<p:push dir="u"/>', '<p:push dir="d"/>', '<p:zoom dir="in"/>', '<p:fade/>'])
})

test('a deck transition applies until a slide overrides it', () => {
  const { slide } = build(['---', 'transition: fade', '---', '# A', '---', '# B', '---', 'transition: none', '---', '# C'])
  assert.deepEqual([1, 2, 3].map(number => transition(slide(number))), ['<p:fade/>', '<p:fade/>', undefined])
})

test('click steps reveal paragraphs and cards in order', () => {
  const { slide, codes } = build(['## Steps', 'always here', '', '<v-click>first</v-click>', '<v-clicks>', '', '- second', '- third', '', '</v-clicks>'])
  assert.deepEqual(codes, [])
  const xml = slide(1), order = [...xml.matchAll(/nodeType="(\w+Effect)"[\s\S]*?<p:pRg st="(\d)" end="\2"\/>/g)].map(match => [match[1], Number(match[2])])
  assert.deepEqual(shownText(xml).slice(1, 5), ['always here', 'first', 'second', 'third'])
  assert.deepEqual(order, [['clickEffect', 1], ['clickEffect', 2], ['clickEffect', 3]])
  assert.match(xml, /<p:bldP spid="3" grpId="0" build="p"\/>/)
  const ids = [...xml.matchAll(/<p:cTn id="(\d+)"/g)].map(match => match[1])
  assert.equal(new Set(ids).size, ids.length)
  const cards = build(['# Cover', '---', '## Cards', '- **A**: 1', '- <v-click>**B**: 2</v-click>']).slide(2)
  assert.match(cards, /<p:spTgt spid="4"\/>[\s\S]*<p:bldP spid="4" grpId="0" animBg="1"\/>/)
})

test('two things on one step appear together', () => {
  const xml = build(['## A', '- x', '- <v-click at="1">one</v-click>', '- <v-click at="1">two</v-click>']).slide(1)
  assert.deepEqual([...xml.matchAll(/nodeType="(\w+Effect)"/g)].map(match => match[1]), ['clickEffect', 'withEffect'])
})

test('steps can be turned off, and a part-line step is reported instead of dropped', () => {
  assert.ok(!build(['---', 'fragments: false', '---', '## A', '<v-click>x</v-click>']).slide(1).includes('<p:timing>'))
  const part = build(['## A', 'before <v-click>after</v-click>'])
  assert.deepEqual(part.codes, ['step_not_exported'])
  assert.ok(shownText(part.slide(1)).includes('before after'))
  assert.ok(!build(['## A', 'plain']).slide(1).includes('<p:timing>'))
})
