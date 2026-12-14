import { deriveMarkdownNameFromPdfFilename } from '@/features/toolbar/ingestUtils'
import { buildPdfWorkspaceAssetFolderName, extractPdfWorkspaceAssetLinks } from './pdfWorkspaceAssetLinks'
import { buildPdfWorkspaceBundleFolderName } from './pdfWorkspacePathUtils'
import { fetchPdfWorkspaceDoc, importPdfToWorkspace, importPdfUrlToWorkspace } from './pdfWorkspaceClient'

export type ImportedPdfWorkspaceMarkdown = {
  docId: string
  outputDirRel: string
  name: string
  markdown: string
  text: string
  strippedEmbeddedBase64Images: boolean
}

function stripEmbeddedBase64ImageSrc(raw: string): { text: string; changed: boolean } {
  const s = String(raw || '')
  const needle = 'data:image/'
  const base64Needle = ';base64,'
  let index = 0
  let changed = false
  let out = ''
  while (index < s.length) {
    const start = s.indexOf(needle, index)
    if (start < 0) {
      out += s.slice(index)
      break
    }
    const base64Pos = s.indexOf(base64Needle, start)
    if (base64Pos < 0) {
      out += s.slice(index)
      break
    }
    out += s.slice(index, start)
    const afterBase64 = base64Pos + base64Needle.length
    const maxScan = Math.min(s.length, afterBase64 + 2_000_000)
    let end = afterBase64
    for (; end < maxScan; end += 1) {
      const ch = s.charCodeAt(end)
      if (ch === 41 || ch === 34 || ch === 39 || ch === 32 || ch === 10 || ch === 13 || ch === 9) break
    }
    changed = true
    out += 'data:image/omitted;base64,'
    index = end
  }
  return { text: out, changed }
}

function yamlQuote(value: string): string {
  return `"${String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

export function buildPdfWorkspaceFrontmatter(args: { docId: string; outputDirRel: string }): string {
  return `---\nkgPdfWorkspaceDocId: ${yamlQuote(args.docId)}\nkgPdfWorkspaceOutputDirRel: ${yamlQuote(args.outputDirRel)}\n---\n\n`
}

export function buildPdfWorkspaceMarkdownText(args: {
  docId: string
  outputDirRel: string
  markdown: string
  documentName?: string
}): { text: string; strippedEmbeddedBase64Images: boolean } {
  const documentName = String(args.documentName || '').trim()
  const assetFolderHint = documentName && extractPdfWorkspaceAssetLinks(args.markdown).length > 0
    ? `> Page images are available in Source Files under \`${buildPdfWorkspaceBundleFolderName(documentName)}/${buildPdfWorkspaceAssetFolderName(documentName)}\`.\n\n`
    : ''
  const stripped = stripEmbeddedBase64ImageSrc(String(args.markdown || ''))
  const notice = stripped.changed ? '> Embedded base64 image data omitted for editor readability.\n\n' : ''
  return {
    text: `${buildPdfWorkspaceFrontmatter({ docId: args.docId, outputDirRel: args.outputDirRel })}${assetFolderHint}${notice}${stripped.text}`,
    strippedEmbeddedBase64Images: stripped.changed,
  }
}

export async function importPdfWorkspaceMarkdown(args: {
  file: File
  outputDirRel: string
}): Promise<ImportedPdfWorkspaceMarkdown> {
  const outputDirRel = String(args.outputDirRel || '').trim()
  if (!outputDirRel) throw new Error('PDF import output directory is required')

  const imported = await importPdfToWorkspace({ file: args.file, outputDirRel })
  if (!imported) throw new Error('PDF import failed')
  if (imported.ok !== true) throw new Error(imported.error || 'PDF import failed')

  const fetched = await fetchPdfWorkspaceDoc({ docId: imported.docId, outputDirRel })
  if (!fetched) throw new Error('PDF import failed')
  if (fetched.ok !== true) throw new Error(fetched.error || 'PDF import failed')

  const markdown = String(fetched.markdown || '')
  const name = deriveMarkdownNameFromPdfFilename(String(imported.name || 'document.md'))
  const built = buildPdfWorkspaceMarkdownText({
    docId: imported.docId,
    outputDirRel,
    markdown,
    documentName: name,
  })
  return {
    docId: imported.docId,
    outputDirRel,
    name,
    markdown,
    text: built.text,
    strippedEmbeddedBase64Images: built.strippedEmbeddedBase64Images,
  }
}

export async function importPdfWorkspaceMarkdownFromUrl(args: {
  url: string
  outputDirRel: string
  nameHint?: string
}): Promise<ImportedPdfWorkspaceMarkdown> {
  const outputDirRel = String(args.outputDirRel || '').trim()
  if (!outputDirRel) throw new Error('PDF import output directory is required')
  const url = String(args.url || '').trim()
  if (!url) throw new Error('PDF import URL is required')

  const imported = await importPdfUrlToWorkspace({
    url,
    outputDirRel,
    nameHint: args.nameHint,
  })
  if (!imported) throw new Error('PDF import failed')
  if (imported.ok !== true) throw new Error(imported.error || 'PDF import failed')

  const fetched = await fetchPdfWorkspaceDoc({ docId: imported.docId, outputDirRel })
  if (!fetched) throw new Error('PDF import failed')
  if (fetched.ok !== true) throw new Error(fetched.error || 'PDF import failed')

  const markdown = String(fetched.markdown || '')
  const name = deriveMarkdownNameFromPdfFilename(String(imported.name || args.nameHint || 'document.md'))
  const built = buildPdfWorkspaceMarkdownText({
    docId: imported.docId,
    outputDirRel,
    markdown,
    documentName: name,
  })
  return {
    docId: imported.docId,
    outputDirRel,
    name,
    markdown,
    text: built.text,
    strippedEmbeddedBase64Images: built.strippedEmbeddedBase64Images,
  }
}
