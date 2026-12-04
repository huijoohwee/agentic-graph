import { parseWebpageFrontmatterMeta, upsertWebpageFrontmatterMeta } from '@/lib/markdown/frontmatter'
import { deriveFilenameFromUrl } from '@/lib/url'
import { readFetchedWebpageFinalUrl } from '@/lib/websites/webpageIframeSrcdoc'
import type { WorkspaceUrlContent } from './types'

export const applyResolvedWorkspaceWebpageUrl = (
  content: WorkspaceUrlContent,
  requestedUrl: string,
): WorkspaceUrlContent => {
  const resolvedUrl = readFetchedWebpageFinalUrl(requestedUrl) || requestedUrl
  if (!resolvedUrl || resolvedUrl === requestedUrl) return content
  const name = `${deriveFilenameFromUrl(resolvedUrl, 'webpage').replace(/\.[a-z0-9]+$/i, '') || 'webpage'}.md`
  const frontmatter = parseWebpageFrontmatterMeta(content.text)
  const text = frontmatter
    ? upsertWebpageFrontmatterMeta(content.text, { ...frontmatter, url: resolvedUrl })
    : content.text
  return { ...content, normalizedUrl: resolvedUrl, name, text }
}
