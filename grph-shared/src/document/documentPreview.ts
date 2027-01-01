import { type DocumentRun } from '../markdown/inlineRuns.js'
import { headingAnchorId } from '../markdown/slugify.js'
import { extractInlineAssets, inspectAsset, type SlideAssets } from '../presentation/slideAssets.js'
import { blockText, parseMarkdownDocument, type MarkdownBlock, type MarkdownComment } from './markdownBlocks.js'

export type DocumentPage = {
  element: HTMLElement
  headings: Array<{ level: number; text: string; element: HTMLElement }>
  comments: MarkdownComment[]
}
const toBase64 = (bytes: Uint8Array): string => { let text = ''; for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000)); return btoa(text) }

/**
 * Draw the page that the Word file will show, from the same reading of the Markdown. Every node is created, never
 * parsed from text, so nothing in a document can run. Looks come from the shared `agentic-document-page` styles.
 */
export const renderDocumentPage = (owner: Document, markdown: string, options: { assets?: SlideAssets; idPrefix?: string } = {}): DocumentPage => {
  const inline = extractInlineAssets(String(markdown ?? '')), parsed = parseMarkdownDocument(inline.markdown), assets: SlideAssets = { ...options.assets, ...inline.assets }
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => { const node = owner.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node }
  const page = el('article', 'agentic-document-page'), headings: DocumentPage['headings'] = [], used = new Map<string, number>(), noted: string[] = [], prefix = options.idPrefix ?? 'document'
  const comments = new Map(parsed.comments.map(comment => [comment.id, comment])), open = new Set<string>()

  const draw = (parent: HTMLElement, runs: readonly DocumentRun[]): void => {
    for (const run of runs) {
      const { object, change } = run
      if (object?.kind === 'comment') { if (!open.delete(object.id) && comments.has(object.id)) open.add(object.id); continue }
      let node: HTMLElement | Text
      if (object?.kind === 'picture') {
        const bytes = Object.hasOwn(assets, object.source) ? assets[object.source] : undefined, asset = bytes && inspectAsset(bytes)
        if (asset?.kind === 'image') {
          const image = el('img')
          image.src = `data:${asset.mimeType};base64,${toBase64(bytes!)}`
          image.alt = object.alt
          image.width = Math.round(object.width ? object.width / 0.75 : asset.width)
          node = image
        } else node = el('em', '', `[${object.alt || object.source}]`)
      } else if (object?.kind === 'note') {
        if (!parsed.notes.has(object.id)) node = owner.createTextNode(`[^${object.id}]`)
        else {
          if (!noted.includes(object.id)) noted.push(object.id)
          node = el('sup', '', String(noted.indexOf(object.id) + 1))
        }
      } else if (object) continue
      else {
        const holder = el('span')
        run.text.split('\n').forEach((line, index) => { if (index > 0) holder.append(el('br')); if (line) holder.append(line) })
        node = holder
        const wrap = (tag: keyof HTMLElementTagNameMap): void => { const box = el(tag); box.append(node); node = box }
        if (run.color) holder.style.color = run.color
        if (run.code) wrap('code')
        if (run.highlight) wrap('mark')
        if (run.script) wrap(run.script === 'sub' ? 'sub' : 'sup')
        if (run.underline) wrap('u')
        if (run.strike) wrap('s')
        if (run.italic) wrap('em')
        if (run.bold) wrap('strong')
        if (node === holder && !run.color && holder.childNodes.length === 1) node = owner.createTextNode(run.text)
        if (run.href && !run.href.startsWith('#')) { const link = el('a'); link.href = run.href; link.rel = 'noreferrer'; link.target = '_blank'; link.append(node); node = link }
      }
      if (change) {
        const mark = el(change.kind === 'insert' ? 'ins' : 'del')
        mark.dataset.agenticChange = change.kind
        mark.title = `${change.author || 'Someone'} ${change.kind === 'insert' ? 'added' : 'deleted'}`
        mark.append(node)
        node = mark
      }
      for (const id of open) { const comment = comments.get(id)!, mark = el('span'); mark.dataset.agenticComment = comment.resolved ? 'resolved' : 'open'; mark.title = `${comment.author || 'Reviewer'}: ${comment.text}`; mark.append(node); node = mark }
      parent.append(node)
    }
    open.clear()
  }
  const edge = (kind: 'header' | 'footer', text: string | undefined): void => {
    if (!text) return
    const node = el(kind, 'agentic-document-page-edge', text.replace(/\{pages?\}/g, '1').replace(/\{title\}/g, parsed.title).replace(/\{date\}/g, new Date().toLocaleDateString(undefined, { dateStyle: 'long' })))
    node.dataset.edge = kind
    page.append(node)
  }

  let lists: Array<{ list: number; ordered: boolean; node: HTMLElement }> = []
  const drawBlock = (block: MarkdownBlock): void => {
    if (block.kind === 'item') {
      lists.length = Math.min(lists.length, block.level + 1)
      let current = lists[block.level]
      if (!current || current.list !== block.list || current.ordered !== block.ordered) {
        const node = block.ordered ? el('ol') : el('ul'), parent = lists[block.level - 1]?.node.lastElementChild ?? page
        if (block.ordered && block.start !== 1) node.setAttribute('start', String(block.start))
        parent.append(node)
        current = { list: block.list, ordered: block.ordered, node }
        lists[block.level] = current
      }
      const item = el('li')
      if (block.task !== null) { const box = el('input'); box.type = 'checkbox'; box.checked = block.task; box.disabled = true; item.append(box, ' ') }
      draw(item, block.runs)
      current.node.append(item)
      return
    }
    lists = []
    if (block.kind === 'heading') {
      const node = el(`h${block.level}`), text = blockText(block), slug = headingAnchorId(text), count = used.get(slug) ?? 0
      used.set(slug, count + 1)
      node.id = `${prefix}-${slug}${count ? `-${count}` : ''}`
      draw(node, block.runs)
      headings.push({ level: block.level, text, element: node })
      page.append(node)
    } else if (block.kind === 'paragraph') {
      const node = el('p')
      if (block.align) node.style.textAlign = block.align
      draw(node, block.runs)
      page.append(node)
    } else if (block.kind === 'quote') { const node = el('blockquote'); draw(node, block.runs); page.append(node) }
    else if (block.kind === 'code') { const node = el('pre', 'agentic-code-text'); node.append(el('code', '', block.text)); page.append(node) }
    else if (block.kind === 'table') {
      const frame = el('div', 'agentic-table-frame'), table = el('table'), body = el('tbody')
      table.dataset.agenticTableFit = 'container'
      block.rows.forEach((row, rowIndex) => {
        const line = el('tr')
        row.forEach((cell, column) => {
          const header = rowIndex < block.header, node = el(header ? 'th' : 'td', header ? 'agentic-table-column-header' : ''), align = cell.align ?? block.align[column]
          if (header) node.scope = 'col'
          if ((cell.columns ?? 1) > 1) node.colSpan = cell.columns!
          if ((cell.rows ?? 1) > 1) node.rowSpan = cell.rows!
          if (align) node.style.textAlign = align
          draw(node, cell.runs)
          line.append(node)
        })
        body.append(line)
      })
      table.append(body); frame.append(table); page.append(frame)
    } else if (block.kind === 'contents') { const node = el('ul'); node.dataset.agenticDocumentContents = ''; page.append(node) }
    else page.append(el('hr'))
  }
  edge('header', parsed.settings.firstHeader ?? parsed.settings.header)
  parsed.blocks.forEach(drawBlock)
  for (const list of page.querySelectorAll('[data-agentic-document-contents]')) for (const heading of headings.filter(entry => entry.level <= 3)) list.append(el('li', '', heading.text))
  if (noted.length > 0) { const list = el('ol'); for (const id of noted) { const item = el('li'); draw(item, parsed.notes.get(id)!); list.append(item) } page.append(el('hr'), list) }
  edge('footer', parsed.settings.firstFooter ?? parsed.settings.footer)
  return { element: page, headings, comments: parsed.comments }
}
