const MAX_INPUT = 160 * 1024, MAX_CONTENT = 64 * 1024
const SHA = /^[a-f\d]{40}(?:[a-f\d]{24})?$/u, HASH = /^[a-f\d]{64}$/u
const SOURCE_PATH = '.todo/docs/kanban.md'
const fail = reason => { throw new Error(`snapshot-${reason}`) }

function cells(line) {
  const value = line.trim()
  if (!value.startsWith('|') || !value.endsWith('|')) return null
  const result = []; let cell = ''
  for (let i = 1; i < value.length - 1; i++) {
    if (value[i] !== '|') { cell += value[i]; continue }
    let slashes = 0
    for (let j = i - 1; j >= 0 && value[j] === '\\'; j--) slashes++
    if (slashes % 2) cell += value[i]
    else { result.push(cell.trim()); cell = '' }
  }
  result.push(cell.trim())
  return result
}

function taskRows(content) {
  if (content.includes('\r')) fail('line-ending')
  const lines = content.split('\n'), start = lines.indexOf('## Task Rows'), end = lines.indexOf('## Ledger Projection', start + 1)
  if (start < 0 || end < 0) fail('task-table')
  const head = lines.findIndex((line, index) => index > start && index < end && line.trim().startsWith('|'))
  if (head < 0 || lines.slice(start + 1, head).some(line => line.trim())) fail('task-header')
  const headers = cells(lines[head]), separator = cells(lines[head + 1] ?? '')
  if (!headers?.length || separator?.length !== headers.length || new Set(headers).size !== headers.length || !headers.includes('id')
    || separator.some(value => !/^:?-{3,}:?$/u.test(value))) fail('task-header')
  const ids = new Set(), tasks = []
  for (const line of lines.slice(head + 2, end)) {
    if (!line.trim()) continue
    const values = cells(line)
    if (!values || values.length !== headers.length) fail('task-row')
    const fields = headers.map((name, index) => [name, values[index]])
    const id = fields.find(([name]) => name === 'id')?.[1]
    if (!id) fail('task-id')
    if (ids.has(id)) fail('duplicate-task-id')
    ids.add(id); tasks.push({ id, fields, rowLine: line })
  }
  return tasks
}

// The owner supplies snapshot.cycle; this only checks its shape (the header is never parsed here).
const realDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
function readCycle(value) {
  if (value === undefined || value === null) return null
  const { id, start, end } = value
  if (typeof id !== 'string' || !id || !realDay(start) || !realDay(end) || start > end) fail('cycle')
  return { id, start, end }
}

async function sha256(value) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function parseWorkspaceTaskSnapshot(input) {
  if (typeof input !== 'string' || input.length > MAX_INPUT) fail('input-size')
  const text = input.trim(), json = text.startsWith('workspace ') ? text.slice(10).trim() : text
  let snapshot
  try { snapshot = JSON.parse(json) } catch { fail('json') }
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) fail('shape')
  if (!['agentic-os/workspace-kanban-snapshot/v1', 'agentic-os/workspace-kanban-snapshot/v2'].includes(snapshot.schema)
    || snapshot.status !== 'available' || snapshot.grantsAuthority !== false) fail('authority')
  const isV2 = snapshot.schema === 'agentic-os/workspace-kanban-snapshot/v2'
  if (!SHA.test(snapshot.configRevision ?? '') || !SHA.test(snapshot.sourceRevision ?? '') || !SHA.test(snapshot.sourceBlob ?? '')
    || snapshot.sourcePath !== SOURCE_PATH || (isV2 ? !SHA.test(snapshot.baseRevision ?? '') : snapshot.baseRevision !== undefined)) fail('source-binding')
  if (!['offline-local', 'local-unpublished', 'stale-local'].includes(snapshot.freshness?.status)
    || snapshot.freshness.remoteRevision !== null) fail('freshness')
  if (typeof snapshot.content !== 'string' || !HASH.test(snapshot.contentSha256 ?? '')
    || !Number.isSafeInteger(snapshot.byteLength) || snapshot.byteLength < 1 || snapshot.byteLength > MAX_CONTENT) fail('content-size')
  const bytes = new TextEncoder().encode(snapshot.content)
  if (bytes.byteLength !== snapshot.byteLength) fail('byte-length')
  if (!globalThis.crypto?.subtle) fail('hash-unavailable')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  const actual = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('')
  if (actual !== snapshot.contentSha256) fail('digest')
  const cycle = readCycle(snapshot.cycle)
  if (snapshot.cycleError !== undefined && (typeof snapshot.cycleError !== 'string' || !snapshot.cycleError)) fail('cycle')
  const tasks = await Promise.all(taskRows(snapshot.content).map(async task => ({ id: task.id, fields: task.fields,
    rowRevision: await sha256(task.rowLine) })))
  return { schema: snapshot.schema, sourceRevision: snapshot.sourceRevision, baseRevision: snapshot.baseRevision,
    freshness: snapshot.freshness.status, sourcePath: snapshot.sourcePath, contentSha256: actual, cycle, cycleError: snapshot.cycleError ?? null, tasks }
}
