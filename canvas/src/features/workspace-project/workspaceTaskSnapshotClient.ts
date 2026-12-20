import { parseWorkspaceTaskSnapshot } from './workspaceTaskSnapshot.mjs'

export type TaskSnapshot = Awaited<ReturnType<typeof parseWorkspaceTaskSnapshot>> & { content: string; document: string }
const ENDPOINT = '/__workspace_project'

export async function workspaceTaskRequest(url: string, token: string, body: unknown, signal?: AbortSignal) {
  const response = await fetch(url, { signal, cache: 'no-store', credentials: 'same-origin', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-workspace-token': token }, body: JSON.stringify(body) })
  const result = await response.json()
  if (!response.ok || !result.ok) throw new Error(result.error?.message || 'Local task operation failed.')
  return result.data
}

export async function readWorkspaceTaskSnapshot(token: string, signal?: AbortSignal): Promise<TaskSnapshot> {
  const data = await workspaceTaskRequest(`${ENDPOINT}/api/kanban/read`, token, {}, signal)
  return { ...await parseWorkspaceTaskSnapshot(JSON.stringify(data)), content: data.content, document: JSON.stringify(data, null, 2) }
}

// Share the initial owner read between the document and dashboard surfaces.
let pending: Promise<{ token: string; snapshot: TaskSnapshot }> | null = null
export function loadWorkspaceTaskSnapshot() {
  if (!pending) {
    pending = (async () => {
      const response = await fetch(`${ENDPOINT}/session`, { cache: 'no-store', credentials: 'same-origin' })
      const session = await response.json()
      if (!response.ok || typeof session.token !== 'string') throw new Error(session.error?.message || 'Local task session is unavailable.')
      return { token: session.token, snapshot: await readWorkspaceTaskSnapshot(session.token) }
    })().finally(() => { pending = null })
  }
  return pending
}
