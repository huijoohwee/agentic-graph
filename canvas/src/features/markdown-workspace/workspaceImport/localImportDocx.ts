const PICTURE_BYTES = 4 * 1024 * 1024

function isWordFile(file: File): boolean {
  return /\.docx$/i.test(String(file.name || ''))
}
const markdownName = (name: string): string => `${name.replace(/\.docx$/i, '') || 'document'}.md`

/** Read a Word file as Markdown with its comments, tracked changes and pictures, and say what stayed behind. */
export async function readWordFileAsMarkdown(file: File): Promise<string> {
  const { readDocumentAsMarkdown } = await import('grph-shared/document/index')
  const { markdown, dropped } = readDocumentAsMarkdown(new Uint8Array(await file.arrayBuffer()), { embedPictures: PICTURE_BYTES })
  if (dropped.length === 0) return markdown
  const header = /^---\n[\s\S]*?\n---\n\n/.exec(markdown)?.[0] ?? ''
  return `${header}> Left in the Word file: ${dropped.join(', ')}.\n\n${markdown.slice(header.length)}`
}

/** Turn every Word file in a selection into a Markdown file first, so the rest of the import treats it like any other. */
export async function convertWordFiles(files: readonly File[]): Promise<{ files: File[]; failed: Array<{ name: string; error: string }> }> {
  const ready: File[] = [], failed: Array<{ name: string; error: string }> = []
  for (const file of files) {
    if (!isWordFile(file)) { ready.push(file); continue }
    try {
      const converted = new File([await readWordFileAsMarkdown(file)], markdownName(file.name), { type: 'text/markdown', lastModified: file.lastModified })
      if (file.webkitRelativePath) Object.defineProperty(converted, 'webkitRelativePath', { value: markdownName(file.webkitRelativePath) })
      ready.push(converted)
    } catch (error) {
      failed.push({ name: file.name, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { files: ready, failed }
}
