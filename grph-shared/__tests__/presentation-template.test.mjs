import assert from 'node:assert/strict'
import test from 'node:test'

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

import { fillPresentationTemplate } from '../dist/presentation/index.js'
import { build, png, shownText, unpack } from './fixtures/presentation.mjs'

const template = (edit = files => files) => {
  const files = unzipSync(build(['# {{Company}}', 'Raise {{ Amount }} by {{Date}}', '<!-- Say {{Company}} twice -->', '---', '## Team', '![Old photo](a.png)', '- one', '- two'], { assets: { 'a.png': png(400, 400) } }).artifact.bytes)
  files['custom/keep.bin'] = Uint8Array.from([1, 2, 3])
  files['[Content_Types].xml'] = strToU8(strFromU8(files['[Content_Types].xml']).replace('</Types>', '<Default Extension="bin" ContentType="application/octet-stream"/></Types>'))
  return zipSync(edit(files))
}
const slide = (result, number) => unpack(result.bytes)[`ppt/slides/slide${number}.xml`]

test('marks are filled everywhere, special characters stay text, and counts are returned', () => {
  const result = fillPresentationTemplate({ template: template(), values: { Company: 'A&B <Robotics> $&', Amount: 'USD 2M\nin two parts', Spare: 1 } })
  assert.deepEqual(shownText(slide(result, 1)).slice(0, 3), ['A&B <Robotics> $&', 'Raise USD 2M', 'in two parts by {{Date}}'])
  assert.match(slide(result, 1), /Raise USD 2M<\/a:t><\/a:r><a:br>/)
  assert.ok(shownText(unpack(result.bytes)['ppt/notesSlides/notesSlide1.xml']).includes('Say A&B <Robotics> $& twice'))
  assert.deepEqual(result.placed, { Company: 2, Amount: 1, Spare: 0 })
  assert.deepEqual(result.unfilled, [{ slide: 1, name: 'Date' }])
  assert.equal(result.slideCount, 2)
})

test('a mark that an editor split over several runs is still filled', () => {
  const split = template(files => {
    files['ppt/slides/slide1.xml'] = strToU8(strFromU8(files['ppt/slides/slide1.xml']).replace(/<a:r>(<a:rPr[^>]*\/>)<a:t>\{\{Company\}\}<\/a:t><\/a:r>/, '<a:r>$1<a:t>To {{Com</a:t></a:r><a:r><a:rPr lang="en-US" b="1"/><a:t>pany</a:t></a:r><a:r>$1<a:t>}} team</a:t></a:r>'))
    return files
  })
  const xml = slide(fillPresentationTemplate({ template: split, values: { Company: 'Northwind' } }), 1)
  assert.equal(shownText(xml).slice(0, 3).join(''), 'To Northwind team')
  assert.match(xml, /<a:rPr lang="en-US" b="1"\/>/)
})

test('everything that is not named keeps its bytes', () => {
  const source = template(), before = unzipSync(source), after = unzipSync(fillPresentationTemplate({ template: source, values: { Company: 'X' } }).bytes)
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort())
  const changed = Object.keys(before).filter(path => Buffer.compare(Buffer.from(before[path]), Buffer.from(after[path])) !== 0)
  assert.deepEqual(changed.sort(), ['ppt/notesSlides/notesSlide1.xml', 'ppt/slides/slide1.xml'])
})

test('named shapes and pictures are replaced in place', () => {
  const xml = slide({ bytes: template() }, 2), names = [...xml.matchAll(/<p:cNvPr id="\d+" name="([^"]+)"/g)].map(match => match[1])
  const text = names.find(name => name.startsWith('Content')), picture = names.find(name => name.startsWith('Picture'))
  const result = fillPresentationTemplate({ template: template(), shapes: [{ slide: 2, shape: text, text: 'first\nsecond & last' }], pictures: [{ slide: 2, shape: picture, bytes: png(800, 200), alt: 'New "photo"' }] })
  const files = unpack(result.bytes), filled = files['ppt/slides/slide2.xml']
  assert.deepEqual(shownText(filled).slice(1, 3), ['first', 'second & last'])
  assert.match(filled, /descr="New &quot;photo&quot;"/)
  assert.match(filled, /<a:blip r:embed="rIdFilled1"\/><a:srcRect l="37500" r="37500"\/>/, 'a wide picture is cropped, not stretched')
  assert.deepEqual(files['ppt/media/filled-1.png'], png(800, 200))
  assert.ok(files['ppt/media/image1.png'], 'the old picture stays in case another slide uses it')
})

test('mistakes and unsafe files are refused with a reason', () => {
  const run = extra => () => fillPresentationTemplate({ template: template(), ...extra })
  assert.throws(run({ shapes: [{ slide: 9, shape: 'x', text: '' }] }), /slide 9 does not exist; the template has 2/)
  assert.throws(run({ shapes: [{ slide: 1, shape: 'Nope', text: '' }] }), /no text shape named "Nope"/)
  assert.throws(run({ pictures: [{ slide: 2, shape: 'Picture 3', bytes: strToU8('nope') }] }), /not a PNG, JPEG or GIF/)
  assert.throws(() => fillPresentationTemplate({ template: strToU8('hello') }), /not a \.pptx/)
  assert.throws(() => fillPresentationTemplate({ template: zipSync({ 'a.txt': strToU8('x') }) }), /not a presentation/)
  assert.throws(() => fillPresentationTemplate({ template: template(files => ({ ...files, 'ppt/vbaProject.bin': strToU8('x') })) }), /macro-enabled/)
  assert.throws(() => fillPresentationTemplate({ template: template(files => ({ ...files, '../evil.xml': strToU8('x') })) }), /unsafe path/)
})
