import { toBase64 } from '../office/embedPictures.js'
import { escapeOfficeXml } from '../office/markdownOfficeModel.js'
import { inspectAsset, type SlideAssets } from './slideAssets.js'
import { isDarkBackground, parseSlideBackground, type SlideBackground } from './slideBackground.js'
import type { SlideParagraph, SlideRun } from './slideBlocks.js'
import { slideChartMarks, SVG_FONT, SVG_INK, SVG_LINE, svgText } from './slideChartSvg.js'
import type { SlideDeckSpec, SlideElementSpec, SlideShape, SlideSpec } from './slideDeck.js'
import { layoutPlaceholders, type Placeholder } from './pptxLayouts.js'
import { lineHeightOf, tableColumnWidths, tableRowHeights, wrapText } from './slideText.js'

const MUTED = 'var(--agentic-intent-neutral-bg, ButtonFace)', LINK = 'var(--agentic-intent-primary-text, LinkText)'
/** Set apart, because the preview may hold no colour of its own: only what an opened file or the source states. */
const rgb = (color: string): string => `rgb(${[0, 2, 4].map(at => Number.parseInt(color.slice(at, at + 2), 16)).join(', ')})`

export type RenderSlideOptions = {
  /** Bytes for the deck's pictures, by the address it uses. Without them a labelled frame stands in. */
  assets?: SlideAssets
}
type Canvas = { ink: string; assets: SlideAssets }

const frame = (element: SlideElementSpec, extra = ''): string => `<rect x="${element.x}" y="${element.y}" width="${element.width}" height="${element.height}" rx="8" fill="${MUTED}" stroke="${SVG_LINE}"${extra}/>`
const dataUrl = (bytes: Uint8Array): string => {
  const asset = inspectAsset(bytes)
  if (asset?.kind !== 'image') return ''
  return `data:${asset.mimeType};base64,${toBase64(bytes)}`
}
const pictureOf = (source: string, { assets }: Canvas): string => Object.hasOwn(assets, source) ? dataUrl(assets[source]!) : ''

type Line = { runs: SlideRun[]; size: number; indent: number; marker: string; align: 'start' | 'middle' | 'end'; gap: number }
/** Break styled words into lines with the same width estimate the layout checks use. */
const wrapRuns = (runs: readonly SlideRun[], width: number, size: number): SlideRun[][] => {
  const lines: SlideRun[][] = [[]], limit = Math.max(1, Math.floor(Math.max(size, width - 8) / (size * 0.55)))
  let used = 0
  for (const run of runs) for (const piece of run.text.split(/(\n|[^\S\n]+)/).filter(Boolean)) {
    const space = /^[^\S\n]+$/.test(piece), glyphs = [...piece].length
    if (piece === '\n' || (!space && used > 0 && used + glyphs > limit)) { lines.push([]); used = 0 }
    if (piece === '\n' || (space && used === 0)) continue
    const line = lines[lines.length - 1]!, last = line[line.length - 1], { text: _, ...style } = run, text = space ? ' ' : piece
    if (last && JSON.stringify({ ...last, text: '' }) === JSON.stringify({ text: '', ...style })) last.text += text
    else line.push({ text, ...style })
    used += space ? 1 : glyphs
  }
  return lines
}
const markerOf = (paragraph: SlideParagraph): string => paragraph.marker === 'bullet' ? '•' : paragraph.marker === 'number' ? `${paragraph.ordinal ?? 1}.` : ''

const layLines = (paragraphs: readonly SlideParagraph[], width: number, fontSize: number, scale: number, align: Line['align']): Line[] => paragraphs.flatMap((paragraph, at) => {
  const size = Math.max(6, Math.max(...paragraph.runs.map(run => run.size ?? 0)) || fontSize) * scale
  const marker = markerOf(paragraph), indent = (paragraph.level * 18 + (marker ? 20 : 0)) * scale
  const side = paragraph.align === 'center' ? 'middle' : paragraph.align === 'right' ? 'end' : align
  return wrapRuns(paragraph.runs, width - indent, size).map((runs, line): Line => ({ runs, size, indent, marker: line === 0 ? marker : '', align: side, gap: line === 0 && at > 0 ? size * 0.25 : 0 }))
})
const spanXml = (run: SlideRun, ink: string): string => {
  const color = run.color ? rgb(run.color) : run.href ? LINK : ink, decoration = [run.underline || run.href ? 'underline' : '', run.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  const attributes = `${color !== ink ? ` fill="${color}"` : ''}${run.bold ? ' font-weight="700"' : ''}${run.italic ? ' font-style="italic"' : ''}${decoration ? ` text-decoration="${decoration}"` : ''}${run.code ? ' font-family="var(--agentic-font-mono, monospace)"' : ''}${run.script ? ` baseline-shift="${run.script === 'sub' ? 'sub' : 'super'}" font-size="70%"` : ''}`
  return attributes ? `<tspan${attributes}>${escapeOfficeXml(run.text)}</tspan>` : escapeOfficeXml(run.text)
}

/** Draw paragraphs in a box. Text that is too tall shrinks as it would in PowerPoint; what still does not fit ends with an ellipsis. */
const textBlock = (paragraphs: readonly SlideParagraph[], box: { x: number; y: number; width: number; height: number }, options: { size: number; ink: string; heading?: boolean; anchor?: SlideElementSpec['anchor']; align?: Line['align'] }): string => {
  const { size, ink, heading = false, anchor = 'top', align = 'start' } = options
  const heightOf = (lines: readonly Line[]): number => lines.reduce((sum, line) => sum + lineHeightOf(line.size, heading) + line.gap, 0)
  let scale = 1, lines = layLines(paragraphs, box.width, size, scale, align)
  while (scale > 0.6 && heightOf(lines) > box.height) lines = layLines(paragraphs, box.width, size, scale -= 0.1, align)
  while (lines.length > 1 && heightOf(lines) > box.height + 2) {
    lines.pop()
    const last = lines[lines.length - 1]!, run = last.runs[last.runs.length - 1]
    if (run && !run.text.endsWith('…')) run.text = `${run.text.trimEnd()}…`
  }
  let y = box.y + (anchor === 'top' ? 0 : (box.height - heightOf(lines)) / (anchor === 'middle' ? 2 : 1))
  return lines.map(line => {
    y += line.gap
    const base = y + line.size, left = box.x + line.indent, x = line.align === 'start' ? left : line.align === 'middle' ? box.x + box.width / 2 : box.x + box.width
    y += lineHeightOf(line.size, heading)
    const words = line.runs.map(run => spanXml(heading ? { ...run, bold: true } : run, ink)).join('')
    const marker = line.marker ? svgText(left - 18 * (line.size / size), base, Number(line.size.toFixed(1)), line.marker, '', ink) : ''
    return words ? `${marker}<text x="${Math.round(x)}" y="${Math.round(base)}" fill="${ink}" ${SVG_FONT} font-size="${Number(line.size.toFixed(1))}"${line.align === 'start' ? '' : ` text-anchor="${line.align}"`}>${words}</text>` : marker
  }).join('')
}
const plainParagraphs = (text: string): SlideParagraph[] => text.split('\n').map(line => ({ runs: [{ text: line }], marker: '', level: 0, step: 0 }))

const tableBlock = (element: SlideElementSpec, { ink }: Canvas): string => {
  const table = element.table!, widths = tableColumnWidths(table, element.width), heights = tableRowHeights(table, element.width, element.fontSize)
  // A table taller than its box shrinks to fit, so the preview never runs over what is below it.
  const scale = Math.min(1, element.height / heights.reduce((sum, height) => sum + height, 0)), size = element.fontSize * scale
  let y = element.y
  return frame({ ...element, height: Math.round(heights.reduce((sum, height) => sum + height, 0) * scale) }) + [table.columns, ...table.rows].map((row, index) => {
    let x = element.x
    const height = heights[index]! * scale
    const cells = row.map((cell, column) => {
      const width = widths[column]!, runs = (table.runs?.[index]?.[column] ?? [{ text: cell }]).map(run => ({ ...run, size, ...(index === 0 ? { bold: true } : {}) }))
      const align = table.alignments[column] === 'right' ? 'end' : table.alignments[column] === 'center' ? 'middle' : 'start'
      const drawn = cell ? textBlock([{ runs, marker: '', level: 0, step: 0 }], { x: x + 8, y: y + 4 * scale, width: width - 16, height: height - 4 * scale }, { size, ink: table.runs ? ink : SVG_INK, align }) : ''
      x += width
      return drawn
    }).join('')
    const rule = index > 0 ? `<line x1="${element.x}" y1="${Math.round(y)}" x2="${element.x + element.width}" y2="${Math.round(y)}" stroke="${SVG_LINE}"/>` : ''
    y += height
    return rule + cells
  }).join('')
}

/** Outlines as points on a unit square. Anything else draws as its bounding box. */
const OUTLINES: Record<string, string> = {
  triangle: '.5,0 1,1 0,1', rtTriangle: '0,0 1,1 0,1', diamond: '.5,0 1,.5 .5,1 0,.5', parallelogram: '.25,0 1,0 .75,1 0,1', trapezoid: '.25,0 .75,0 1,1 0,1',
  hexagon: '.25,0 .75,0 1,.5 .75,1 .25,1 0,.5', pentagon: '.5,0 1,.38 .81,1 .19,1 0,.38', homePlate: '0,0 .8,0 1,.5 .8,1 0,1', chevron: '0,0 .8,0 1,.5 .8,1 0,1 .2,.5',
  rightArrow: '0,.25 .6,.25 .6,0 1,.5 .6,1 .6,.75 0,.75', leftArrow: '1,.25 .4,.25 .4,0 0,.5 .4,1 .4,.75 1,.75', upArrow: '.25,1 .25,.4 0,.4 .5,0 1,.4 .75,.4 .75,1', downArrow: '.25,0 .25,.6 0,.6 .5,1 1,.6 .75,.6 .75,0',
  star5: '.5,0 .62,.38 1,.38 .69,.62 .81,1 .5,.76 .19,1 .31,.62 0,.38 .38,.38',
}
const shapeBlock = (element: SlideElementSpec, shape: SlideShape): string => {
  const { x, y, width, height } = element, paint = `fill="${shape.fill ? rgb(shape.fill) : 'none'}"${shape.line ? ` stroke="${rgb(shape.line)}"` : ''}`
  if (shape.preset === 'ellipse') return `<ellipse cx="${x + width / 2}" cy="${y + height / 2}" rx="${width / 2}" ry="${height / 2}" ${paint}/>`
  if (/^(?:line|straightConnector1|bentConnector\d|curvedConnector\d)$/.test(shape.preset)) return `<line x1="${x}" y1="${y}" x2="${x + width}" y2="${y + height}" stroke="${shape.line ? rgb(shape.line) : SVG_LINE}"/>`
  const points = OUTLINES[shape.preset]
  if (points) return `<polygon points="${points.split(' ').map(point => { const [px, py] = point.split(',').map(Number); return `${Math.round(x + width * px!)},${Math.round(y + height * py!)}` }).join(' ')}" ${paint}/>`
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}"${/^round/.test(shape.preset) ? ` rx="${Math.round(Math.min(width, height) * 0.1667)}"` : ''} ${paint}/>`
}

const mediaBlock = (element: SlideElementSpec, canvas: Canvas): string => {
  const source = element.image?.src ?? element.video?.poster ?? '', data = source && pictureOf(source, canvas)
  const label = `${element.image ? 'Picture' : 'Video'}: ${element.text || element.image?.src || element.video?.src || ''}`
  const crop = element.image?.crop, title = `<title>${escapeOfficeXml(label)}</title>`
  // A cropped picture fills its box: show the kept part of a unit square stretched over it.
  const picture = data && crop
    ? `<svg x="${element.x}" y="${element.y}" width="${element.width}" height="${element.height}" viewBox="${crop[0]} ${crop[1]} ${1 - crop[0] - crop[2]} ${1 - crop[1] - crop[3]}" preserveAspectRatio="none"><image width="1" height="1" href="${data}" preserveAspectRatio="none">${title}</image></svg>`
    : data
    ? `<image x="${element.x}" y="${element.y}" width="${element.width}" height="${element.height}" href="${data}" preserveAspectRatio="xMidYMid meet">${title}</image>`
    : frame(element, ' stroke-dasharray="6 4"') + textBlock(plainParagraphs(label), { x: element.x + 16, y: element.y + 14, width: element.width - 32, height: element.height - 28 }, { size: element.fontSize, ink: SVG_INK })
  if (!element.video) return picture
  const cx = element.x + element.width / 2, cy = element.y + element.height / 2, r = Math.min(28, element.width / 6, element.height / 6)
  return `${picture}<path d="M${cx - r * 0.7} ${cy - r}L${cx + r} ${cy}L${cx - r * 0.7} ${cy + r}Z" fill="${MUTED}" stroke="${SVG_INK}"/>`
}

/** Opened files state their own text positions; a Markdown slide takes them from its layout. */
const placeholderFor = (element: SlideElementSpec, slide: SlideSpec): Placeholder | undefined => {
  const role = element.kind === 'heading' ? 'heading' : element.kind === 'note' ? 'note' : element.kind === 'body' ? 'body' : ''
  return role ? layoutPlaceholders(slide.layout).find(item => item.role === role) : undefined
}
const renderElement = (element: SlideElementSpec, slide: SlideSpec, canvas: Canvas): string => {
  const { ink } = canvas
  let body = ''
  if (element.table) body = tableBlock(element, canvas)
  else if (element.chart) body = slideChartMarks(element.chart, element, ink)
  else if (element.image || element.video) body = mediaBlock(element, canvas)
  else if (element.kind === 'metric') {
    const [label = '', ...value] = element.text.split('\n')
    const size = element.fontSize
    body = frame(element) + textBlock([{ runs: [{ text: label, size: size * 0.7 }], marker: '', level: 0, step: 0 }, { runs: [{ text: value.join('\n'), bold: true, size: size * 1.2 }], marker: '', level: 0, step: 0 }], { x: element.x + 16, y: element.y + 14, width: element.width - 32, height: element.height - 28 }, { size, ink: SVG_INK, anchor: 'middle' })
  } else {
    const placeholder = placeholderFor(element, slide), inset = element.shape ? 8 : 0
    const align = placeholder?.align === 'ctr' || element.shape && !element.paragraphs?.some(paragraph => paragraph.align) ? 'middle' : 'start'
    const anchor = element.anchor ?? (element.shape ? 'middle' : placeholder?.anchor === 'ctr' ? 'middle' : placeholder?.anchor === 'b' ? 'bottom' : 'top')
    const paragraphs = element.paragraphs ?? (element.text ? plainParagraphs(element.text) : [])
    body = (element.shape ? shapeBlock(element, element.shape) : '')
      + textBlock(paragraphs, { x: element.x + inset, y: element.y + inset / 2, width: element.width - inset * 2, height: element.height - inset }, { size: element.fontSize, ink: element.shape?.fill ? isDarkBackground({ kind: 'solid', color: element.shape.fill }) ? 'white' : 'black' : ink, heading: element.kind === 'heading', anchor, align })
  }
  const turn = element.rotation ? ` transform="rotate(${element.rotation} ${element.x + element.width / 2} ${element.y + element.height / 2})"` : ''
  return `<g data-element-id="${escapeOfficeXml(element.id)}" data-element-kind="${element.kind}"${turn}>${body}</g>`
}

const backgroundXml = (background: SlideBackground | null, width: number, height: number, canvas: Canvas, id: string): string => {
  const sheet = `<rect width="${width}" height="${height}" fill="var(--agentic-panel-background, Canvas)"/>`
  if (background?.kind === 'solid') return `<rect width="${width}" height="${height}" fill="${rgb(background.color)}"/>`
  if (background?.kind === 'gradient') return `<linearGradient id="${id}" gradientTransform="rotate(${background.angle - 90} .5 .5)">${background.stops.map(stop => `<stop offset="${stop.at}%" stop-color="${rgb(stop.color)}"/>`).join('')}</linearGradient><rect width="${width}" height="${height}" fill="url(#${id})"/>`
  const data = background?.kind === 'image' ? pictureOf(background.src, canvas) : ''
  return data ? `${sheet}<image width="${width}" height="${height}" href="${data}" preserveAspectRatio="xMidYMid slice"/>` : sheet
}

/** Render one slide of the layout model as a self-contained, script-free and style-free SVG. */
export const renderSlideDeckSvg = (deck: SlideDeckSpec, slideIndex = 0, { assets = {} }: RenderSlideOptions = {}): string => {
  const { stageWidth: width, stageHeight: height, slides } = deck
  const index = Math.max(0, Math.min(slides.length - 1, Math.floor(slideIndex))), slide = slides[index]
  const background = slide?.settings?.background ? parseSlideBackground(slide.settings.background) : null
  // A stated background keeps its colour in every theme, so its text may not follow the theme either.
  const ink = !background || background.kind === 'image' ? SVG_INK : isDarkBackground(background) ? 'white' : 'black', canvas = { ink, assets }
  const page = slide ? svgText(width - 24, height - 18, 12, `${index + 1} / ${slides.length}`, ' text-anchor="end"', ink) : ''
  const stamp = deck.stamp ? svgText(24, height - 18, 12, deck.stamp, '', ink) : ''
  const label = `${slide?.title || `Slide ${index + 1}`}${slide?.settings?.hidden ? ' (hidden)' : ''}`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeOfficeXml(label)}">${backgroundXml(background, width, height, canvas, `slide-${index + 1}-background`)}${slide ? [...(slide.backdrop ?? []), ...slide.elements].map(element => renderElement(element, slide, canvas)).join('') : ''}${stamp}${page}</svg>`
}
