import { strFromU8, unzipSync } from 'fflate'

import { buildPresentationArtifactFromMarkdown } from '../../dist/presentation/index.js'

export const TABLE = ['| Measure | Base | Downside |', '| :--- | ---: | :---: |', '| Runway | **9 months** | 6 months |', '| A \\| B | 63% | 55% |']

/** A solid PNG header with real dimensions; enough for the type and size check. */
export const png = (width = 640, height = 400) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  0, 0, width >> 8, width & 255, 0, 0, height >> 8, height & 255, 8, 2, 0, 0, 0, 0, 0, 0, 0])
export const mp4 = () => Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0, 0, 0, 0, 0x6d, 0x70, 0x34, 0x32, 0x69, 0x73, 0x6f, 0x6d])

export const unpack = bytes => Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, data]) => [path, /\.(?:xml|rels)$/.test(path) ? strFromU8(data) : data]))
export const build = (markdown, options = {}) => {
  const artifact = buildPresentationArtifactFromMarkdown({ markdown: Array.isArray(markdown) ? markdown.join('\n') : markdown, ...options })
  const files = unpack(artifact.bytes)
  return { artifact, files, slide: number => files[`ppt/slides/slide${number}.xml`], rels: number => files[`ppt/slides/_rels/slide${number}.xml.rels`], codes: artifact.findings.map(finding => finding.code) }
}
const decode = value => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
export const shownText = xml => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(match => decode(match[1]))
export const tableRows = xml => [...xml.matchAll(/<a:tr [\s\S]*?<\/a:tr>/g)].map(([row]) => [...row.matchAll(/<a:tc>[\s\S]*?<\/a:tc>/g)].map(([cell]) => shownText(cell).join('')))
