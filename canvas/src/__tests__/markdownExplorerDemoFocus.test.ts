import assert from 'node:assert/strict'
import { resolveMarkdownExplorerDemoFile } from '@/features/markdown-workspace/markdownExplorerDemoFocus'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'

export function testMarkdownExplorerFocusesOnlyTheActiveNativeDemoFile() {
  const id = 'preset-demo-canvas-sketch-452cc774-116f-400b-92e1-6bfbbdc901e9'
  const path = `/docs/demos/canvas-sketch/${id}/demo.md`
  const entry: WorkspaceEntry = { path, parentPath: path.slice(0, -8), kind: 'file', name: 'demo.md', updatedAtMs: 0 }
  const other: WorkspaceEntry = { path: '/docs/other.md', parentPath: '/docs', kind: 'file', name: 'other.md', updatedAtMs: 0 }
  const text = `---\ntitle: Sketch on Canvas · Demo\ngraphId: ${id}\ndemo_only: true\npreset_id: canvas-sketch\n---\n# Sketch\n`
  const args = { activePath: path, activeDocumentKey: path.slice(1), activeDocumentText: text, entries: [other, entry] }
  assert.equal(resolveMarkdownExplorerDemoFile(args), entry)
  for (const changes of [
    { activePath: other.path }, { activeDocumentKey: 'docs/other.md' }, { entries: [other] },
    { activeDocumentText: text.replace('demo_only: true', 'demo_only: false') },
    { activeDocumentText: text.replace('preset_id: canvas-sketch', 'preset_id: other') },
    { activeDocumentText: text.replace(id, 'another-id') }, { activeDocumentText: '---\ninvalid: [\n---' },
  ]) assert.equal(resolveMarkdownExplorerDemoFile({ ...args, ...changes }), null)
}
