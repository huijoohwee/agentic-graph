import assert from 'node:assert/strict'
import test from 'node:test'

import { listSlideAssetSources } from '../dist/presentation/index.js'
import { inspectAsset } from '../dist/presentation/slideAssets.js'
import { build, mp4, png, shownText } from './fixtures/presentation.mjs'

const size = xml => { const [, cx, cy] = /<p:pic>[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/.exec(xml); return Number(cx) / Number(cy) }

test('a picture is embedded with its alternative text and its own proportions', () => {
  const { slide, rels, files, codes } = build(['## Product', '![Robot arm & belt](./arm.png "Arm")', 'Caption text'], { assets: { './arm.png': png(640, 400) } })
  assert.deepEqual(codes, [])
  assert.match(slide(1), /<p:pic>[\s\S]*descr="Robot arm &amp; belt"/)
  assert.ok(Math.abs(size(slide(1)) - 1.6) < 0.001)
  assert.match(rels(1), /relationships\/image" Target="\.\.\/media\/image1\.png"/)
  assert.deepEqual(files['ppt/media/image1.png'], png(640, 400))
  assert.match(files['[Content_Types].xml'], /<Default Extension="png" ContentType="image\/png"\/>/)
  assert.ok(shownText(slide(1)).includes('Caption text') && !shownText(slide(1)).includes('Robot arm & belt'))
})

test('sized and captioned pictures, repeated pictures and background pictures work', () => {
  const assets = { 'a.png': png(400, 400) }
  const sized = build(['## A', '<img src="a.png" alt="Alt" width="200" height="100">'], { assets })
  assert.match(sized.slide(1), /<a:ext cx="2540000" cy="1270000"\/>/)
  const figure = build(['## A', '<figure>', '<img src="a.png" alt="Alt">', '<figcaption>Source: ledger, FY26</figcaption>', '</figure>', '---', '## B', '![Alt](a.png)'], { assets })
  assert.ok(shownText(figure.slide(1)).includes('Source: ledger, FY26'))
  assert.equal(Object.keys(figure.files).filter(path => path.startsWith('ppt/media/')).length, 1, 'one file is stored once')
  assert.match(build(['## A', 'x', '---', 'background: a.png', '---', '## B'], { assets }).slide(2), /<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rId\d+"\/>/)
})

test('a missing or unsupported picture is visible on the slide and in the findings', () => {
  const missing = build(['## A', '![Team photo](./team.png)'])
  assert.deepEqual(missing.codes, ['missing_asset'])
  assert.ok(shownText(missing.slide(1)).includes('Team photo'))
  const wrong = build(['## A', '![Logo](./logo.svg)'], { assets: { './logo.svg': new TextEncoder().encode('<svg/>') } })
  assert.deepEqual(wrong.codes, ['unsupported_asset'])
  assert.deepEqual(build(['## A', '![](a.png)'], { assets: { 'a.png': png() } }).codes, ['missing_alt_text'])
  assert.equal(inspectAsset(new TextEncoder().encode('<html>')), null, 'a file name never decides the type')
})

test('a data address becomes a stored picture, however long its line is', () => {
  const large = new Uint8Array(9_000)
  large.set(png(300, 200))
  const { codes, files } = build(['## A', `![Chart](data:image/png;base64,${Buffer.from(large).toString('base64')})`])
  assert.deepEqual(codes, [])
  assert.equal(files['ppt/media/image1.png'].length, 9_000)
  const vector = build(['## A', `![Logo](data:image/svg+xml;base64,${Buffer.from('<svg/>'.repeat(2_000)).toString('base64')})`, '![Bad](data:image/png;base64,A)'])
  assert.deepEqual(vector.codes, ['unsupported_asset', 'missing_asset'], 'an inline picture that cannot be used is reported, not fatal')
})

test('a video plays from the file, with a poster and its playback options', () => {
  const { slide, rels, files, codes } = build(['## Demo', '<video src="./demo.mp4" poster="./arm.png" title="Two-minute demo" autoplay muted loop></video>'], { assets: { './demo.mp4': mp4(), './arm.png': png() } })
  assert.deepEqual(codes, [])
  assert.match(slide(1), /descr="Two-minute demo"><a:hlinkClick r:id="" action="ppaction:\/\/media"\/>/)
  assert.match(slide(1), /<a:videoFile r:link="rId\d+"\/>[\s\S]*<p14:media [^>]*r:embed="rId\d+"\/>/)
  assert.match(slide(1), /<p:cMediaNode vol="80000" mute="1"><p:cTn id="\d+" repeatCount="indefinite"/)
  assert.match(slide(1), /cmd="playFrom\(0\.0\)"/)
  assert.equal((rels(1).match(/media\/media1\.mp4/g) || []).length, 2)
  assert.match(files['docProps/app.xml'], /<MMClips>1<\/MMClips>/)
  const plain = build(['## Demo', '![video Tour](tour.mp4)'], { assets: { 'tour.mp4': mp4() } })
  assert.ok(!plain.slide(1).includes('playFrom'))
  assert.deepEqual([...plain.files['ppt/media/image1.png'].slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'a video without a poster gets a plain one')
})

test('online video, audio and web pages become links and are reported', () => {
  const { slide, rels, codes } = build(['## A', 'https://www.youtube.com/watch?v=abc', '', '<audio src="https://example.test/voice.mp3" title="Narration"></audio>'])
  assert.deepEqual(codes, ['media_as_link', 'media_as_link'])
  assert.deepEqual(shownText(slide(1)).slice(1, 3), ['https://www.youtube.com/watch?v=abc', 'Narration'])
  assert.match(rels(1), /Target="https:\/\/www\.youtube\.com\/watch\?v=abc" TargetMode="External"/)
})

test('only local files are asked for, never addresses or absolute schemes', () => {
  assert.deepEqual(listSlideAssetSources(['---', 'background: ./cover.png', '---', '![a](img/a.png)', '![b](https://x.test/b.png)', '<video src="v.mp4" poster="p.png"></video>', '![c](file:///etc/passwd)', '![d](data:image/png;base64,AA)', '```', '![e](code.png)', '```'].join('\n')),
    ['./cover.png', 'img/a.png', 'v.mp4', 'p.png'])
})
