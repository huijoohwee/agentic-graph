const PICTURE_BYTES = 4 * 1024 * 1024
const OFFICE_NAME = /\.(docx|pptx|potx|xlsx)$/i

const markdownName = (name: string): string => `${name.replace(OFFICE_NAME, '') || 'document'}.md`

/** Put what stayed behind where the reader sees it first: under the settings of a document or workbook, or in the notes of a deck's first slide. */
const withDropped = (markdown: string, dropped: readonly string[], kind: 'docx' | 'pptx' | 'xlsx'): string => {
  if (dropped.length === 0) return markdown
  const header = /^---\n[\s\S]*?\n---\n\n/.exec(markdown)?.[0] ?? '', rest = markdown.slice(header.length)
  if (kind !== 'pptx') return `${header}> Left in the ${kind === 'docx' ? 'Word' : 'Excel'} file: ${dropped.join(', ')}.\n\n${rest}`
  const next = rest.indexOf('\n\n---\n', 4), at = next < 0 ? rest.length : next
  return `${header}${rest.slice(0, at).trimEnd()}\n\n<!-- notes: Left in the PowerPoint file: ${dropped.join(', ')}. -->${next < 0 ? '\n' : ''}${rest.slice(at)}`
}

/** Read a Word, PowerPoint or Excel file as Markdown, and say what stayed behind. */
export async function readOfficeFileAsMarkdown(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (/\.docx$/i.test(file.name)) {
    const { readDocumentAsMarkdown } = await import('grph-shared/document/index')
    const { markdown, dropped } = readDocumentAsMarkdown(bytes, { embedPictures: PICTURE_BYTES })
    return withDropped(markdown, dropped, 'docx')
  }
  if (/\.xlsx$/i.test(file.name)) {
    const { readWorkbookAsMarkdown } = await import('grph-shared/office/markdownOfficeArtifacts')
    const { markdown, dropped } = readWorkbookAsMarkdown(bytes)
    return withDropped(markdown, dropped, 'xlsx')
  }
  const { readPresentationAsMarkdown } = await import('grph-shared/presentation/index')
  const { markdown, dropped } = readPresentationAsMarkdown(bytes, { embedPictures: PICTURE_BYTES })
  return withDropped(markdown, dropped, 'pptx')
}

/** Turn every Office file in a selection into a Markdown file first, so the rest of the import treats it like any other. */
export async function convertOfficeFiles(files: readonly File[]): Promise<{ files: File[]; failed: Array<{ name: string; error: string }> }> {
  const ready: File[] = [], failed: Array<{ name: string; error: string }> = []
  for (const file of files) {
    if (!OFFICE_NAME.test(String(file.name || ''))) { ready.push(file); continue }
    try {
      const converted = new File([await readOfficeFileAsMarkdown(file)], markdownName(file.name), { type: 'text/markdown', lastModified: file.lastModified })
      if (file.webkitRelativePath) Object.defineProperty(converted, 'webkitRelativePath', { value: markdownName(file.webkitRelativePath) })
      ready.push(converted)
    } catch (error) {
      failed.push({ name: file.name, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { files: ready, failed }
}
