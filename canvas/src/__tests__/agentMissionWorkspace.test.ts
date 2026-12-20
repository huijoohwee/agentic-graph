import { buildWorkspaceProjectSource } from '@/features/workspace-project/WorkspaceProjectSource'
import assert from 'node:assert/strict'
import { agentMissionWorkspace, agentMissionSourceDocument, resolveAgentMissionSource } from '@/features/agent-ready/agentMissionWorkspace'
import { readWorkflowImport } from '@/features/agent-ready/agentWorkflowImport'
import { resolveMarkdownWorkspaceInitialPaneVisibility } from '@/features/markdown-workspace/main/types'

export async function testAgentMissionWorkspaceLifecycle() {
  const members = ['os', 'graph'].map(id => ({ id, manifest: `.artifacts/workflows/${id}/manifest.json`,
    digest: id === 'os' ? 'a'.repeat(64) : 'b'.repeat(64), source: { repository: `github.com/example/${id}` },
    context: { workflowId: 'mission-1', worktreeId: `${id}--mission` }, missing: ['ci'] }))
  const importBoundary = async (id: string, boundary: string, sequence: number) => {
    const manifest = { schema: 'agentic-os/workflow-group/v1', id, boundary, sequence, members }
    const text = JSON.stringify(manifest, null, 2) + '\n'
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(n => n.toString(16).padStart(2, '0')).join('')
    let calls = 0
    const request = (async () => {
      calls++
      const page = { schema: 'agent-toolkit-run/v1', runId: `workflow-${id}`, authority: false, status: 'running',
        observedAt: Date.now(), expiresAt: Date.now() + 60000, manifestDigest: digest, cohortId: id,
        profile: { workflow: { members, boundary, sequence } }, spans: [{ spanId: 'root' }],
        page: { offset: 0, total: 1, nextCursor: null }, coverage: { sourcePartial: true } }
      return new Response(`data: ${JSON.stringify(page)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
    }) as typeof fetch
    const trace = await readWorkflowImport(text, 'manifest.json', new AbortController().signal, request)
    assert.equal(calls, 1); assert.equal(trace.workflowManifest?.text, text)
    assert.equal(trace.workflowManifest?.digest, digest)
    return trace
  }
  const local = buildWorkspaceProjectSource([{ id: 'demo', version: 'a'.repeat(40), loaded: true,
    files: ['project.md', 'notes/plan draft.md', 'notes/status.md'] }])
  assert.equal(local.entries.filter(entry => entry.path === '/.workspace').length, 1)
  assert.equal(local.entries.filter(entry => entry.path === '/.workspace/projects/demo/notes').length, 1)
  assert.deepEqual(local.targets.get('/.workspace/projects/demo/notes/plan%20draft.md'), {
    path: '/.workspace/projects/demo/notes/plan%20draft.md', projectId: 'demo', filePath: 'notes/plan draft.md',
  })
  assert.equal(local.targets.get('/.workspace/projects/demo/project.md')?.filePath, 'project.md')
  assert.equal(buildWorkspaceProjectSource(null).entries.length, 0)
  const empty = agentMissionWorkspace(null)
  assert.equal(empty.markdownPath, '/.workspace/project.md')
  assert.equal(empty.entries.some(entry => entry.name === 'unobserved'), false)
  assert.equal(empty.entries.filter(entry => entry.path === empty.markdownPath && entry.kind === 'file').length, 1)
  assert.equal(resolveAgentMissionSource(null, empty.markdownPath), empty.markdownPath)
  assert.equal(resolveAgentMissionSource(null, undefined), '/.workspace/agent-mission.inspection.json', 'The empty inspection remains available at the workspace root')
  assert.equal(agentMissionSourceDocument(null, empty.markdownPath), null, 'Markdown is rendered by the existing project document view')
  const start = await importBoundary('mission-1', 'start', 1), projection = agentMissionWorkspace(start)
  assert.equal(projection.root, '/.workspace/mission-1')
  assert.equal(projection.manifestPath, '/.workspace/mission-1/agent-mission.manifest.json')
  const document = agentMissionSourceDocument(start, projection.manifestPath)
  assert.equal(document?.kind, 'manifest')
  assert.equal(document?.path, projection.manifestPath)
  assert.equal(document?.text, start.workflowManifest?.text, 'Preserve exact archive whitespace and trailing newline')
  assert.equal(projection.references.size, 3)
  assert.equal(projection.references.get(`${projection.root}/codebase-index.ref.json`)?.status, 'unobserved')
  assert.equal(resolveAgentMissionSource(start, `${projection.root}/codebase-index.ref.json`), `${projection.root}/codebase-index.ref.json`)
  assert(projection.entries.some(row => row.path === '/.workspace/mission-1/.worktrees/os/manifest.ref.json'))
  assert.equal(projection.references.get('/.workspace/mission-1/.worktrees/graph/manifest.ref.json')?.digest, 'b'.repeat(64))
  const memberDocument = agentMissionSourceDocument(start, '/.workspace/mission-1/.worktrees/graph/manifest.ref.json')
  assert.equal(memberDocument?.kind, 'reference')
  assert.equal(JSON.parse(memberDocument!.text).digest, 'b'.repeat(64))
  assert.equal(new Set(projection.entries.map(row => row.path)).size, projection.entries.length)
  assert.equal(resolveMarkdownWorkspaceInitialPaneVisibility({ activeDocumentKey: projection.manifestPath }).json, true)
  assert.equal(projection.markdownPath, '/.workspace/mission-1/project.md')
  assert.equal(resolveAgentMissionSource(start, undefined), projection.manifestPath)
  assert.equal(resolveAgentMissionSource(start, '/agent-mission/agent-mission.md'), projection.manifestPath)
  assert.equal(resolveAgentMissionSource(start, projection.markdownPath), projection.markdownPath)
  assert.equal(resolveAgentMissionSource(start, null), null)
  for (const path of [null, undefined, '/etc/passwd', projection.markdownPath, `${projection.root}/../agent-mission.manifest.json`])
    assert.equal(agentMissionSourceDocument(start, path), null, 'Only exact native documents can be resolved')
  const codebase = { index: { path: '/.workspace/codebase-index/source/index.manifest.json', text: '{}',
    value: { graphId: 'kg:graph:source', snapshotDigest: 'c'.repeat(64) } },
    reference: { path: `${projection.root}/codebase-index.ref.json`, value: { workflowId: 'mission-1' } } }
  const indexed = agentMissionWorkspace(start, codebase)
  assert.equal(indexed.references.get(`${projection.root}/codebase-index.manifest.json`), codebase.index.value)
  assert.equal(JSON.parse(agentMissionSourceDocument(start, `${projection.root}/codebase-index.manifest.json`, codebase)!.text).snapshotDigest, 'c'.repeat(64))
  assert.equal(resolveAgentMissionSource(start, `${projection.root}/codebase-index.manifest.json`, codebase), `${projection.root}/codebase-index.manifest.json`)
  assert.equal(resolveAgentMissionSource(start, undefined, codebase), projection.manifestPath)
  const end = await importBoundary('mission-1', 'end', 2)
  assert.equal(agentMissionWorkspace(end).manifestPath, projection.manifestPath)
  assert.notEqual(end.workflowManifest?.digest, start.workflowManifest?.digest)
  assert.equal(agentMissionSourceDocument(end, projection.manifestPath)?.text, end.workflowManifest?.text)
  assert.notEqual(agentMissionSourceDocument(end, projection.manifestPath)?.text, document?.text)
  assert.equal(end.status, 'running'); assert.equal(end.partial, true)
  const next = await importBoundary('mission-2', 'start', 1)
  assert.notEqual(agentMissionWorkspace(next).root, projection.root)
  assert.equal(resolveAgentMissionSource(next, projection.manifestPath), agentMissionWorkspace(next).manifestPath)
  assert.equal(resolveAgentMissionSource(next, projection.markdownPath), agentMissionWorkspace(next).manifestPath)
  assert.equal(agentMissionSourceDocument(next, projection.manifestPath), null, 'Never relabel another mission path with current archive bytes')
  assert.equal(agentMissionSourceDocument(null, projection.manifestPath), null)
  assert(agentMissionWorkspace({ ...start, workflowManifest: undefined }).manifestPath.endsWith('inspection.json'))
}
