import { parseMarkdownFrontmatter, splitMarkdownLines } from '@/lib/markdown'
import { record } from './missionControlProjection'

export type ProjectWorkspaceSource = {
  path: string; title: string; body: string; text: string; header: string
  pinned: { repository: string; path: string; revision: string; digest: string; url: string } | null
}

/** Project content is the selected workspace document, with its declared source reference. */
export function projectWorkspaceSource(path: string | null, name: string | null, text: string | null): ProjectWorkspaceSource | null {
  const normalize = (value: string) => value.replace(/^\/+/, '')
  if (!path?.toLowerCase().endsWith('.md') || path.startsWith('/.workspace/') || !name || !text
    || normalize(path) !== normalize(name)) return null
  const lines = splitMarkdownLines(text), { meta, startIndex } = parseMarkdownFrontmatter(lines)
  const pin = record(meta.pinned_source), string = (value: unknown) => typeof value === 'string' ? value.trim() : ''
  const repository = string(pin.repository), sourcePath = string(pin.path), revision = string(pin.commit), digest = string(pin.content_sha256)
  const valid = /^[\w.-]+\/[\w.-]+$/.test(repository) && /^[a-f\d]{40}$/i.test(revision)
    && sourcePath.split('/').every(part => part && part !== '.' && part !== '..') && /^[a-f\d]{64}$/i.test(digest)
  return { path, title: string(meta.title) || path.split('/').at(-1) || 'Workspace document', text,
    header: lines.slice(0, startIndex).join('\n'), body: lines.slice(startIndex).join('\n'),
    pinned: valid ? { repository, path: sourcePath, revision, digest,
      url: `https://github.com/${repository}/blob/${revision}/${sourcePath.split('/').map(encodeURIComponent).join('/')}` } : null }
}
