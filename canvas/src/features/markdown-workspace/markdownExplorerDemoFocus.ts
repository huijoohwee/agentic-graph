import { load as loadYaml } from 'js-yaml'
import { extractYamlFrontmatterHeaderBlock } from '@/lib/markdown/frontmatter'
import { workspaceDocumentKey } from '@/features/workspace-fs/path'
import type { WorkspaceEntry, WorkspacePath } from '@/features/workspace-fs/types'

/** Resolve only the document created by the native preset Demo action. */
export function resolveMarkdownExplorerDemoFile(args: {
  activePath: WorkspacePath | null
  activeDocumentKey?: string
  activeDocumentText?: string
  entries: WorkspaceEntry[]
}): WorkspaceEntry | null {
  const { activePath, activeDocumentKey, activeDocumentText, entries } = args
  if (!activePath || !activeDocumentText || activeDocumentText.length > 500_000
    || (activeDocumentKey && workspaceDocumentKey(activePath) !== activeDocumentKey)) return null
  const match = /^\/docs\/demos\/([a-z0-9-]+)\/(preset-demo-\1-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/demo\.md$/.exec(activePath)
  if (!match) return null
  const header = extractYamlFrontmatterHeaderBlock(activeDocumentText)
  if (!header || header.yamlText.length > 500_000) return null
  try {
    const meta = loadYaml(header.yamlText) as Record<string, unknown> | null
    if (!meta || meta.demo_only !== true || meta.preset_id !== match[1] || meta.graphId !== match[2]) return null
  } catch { return null }
  return entries.find(entry => entry.kind === 'file' && entry.path === activePath) || null
}
