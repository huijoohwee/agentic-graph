import { execFile as execFileCallback } from 'node:child_process';
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFile = promisify(execFileCallback);
const GRAPH_CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMP_ROOT = process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp';
const LIMIT = 256 * 1024;
const SHA = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const STATUSES = new Set(['triage', 'backlog', 'ready', 'doing', 'blocked', 'review', 'done']);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

function environment() {
  const allowed = ['HOME', 'LANG', 'LC_ALL', 'PATH', 'TEMP', 'TMP', 'TMPDIR'];
  return Object.fromEntries(allowed.filter(key => process.env[key]).map(key => [key, process.env[key]]));
}

async function localCommand(command, args, cwd, timeout = 10000) {
  return execFile(command, args, { cwd, encoding: 'utf8', timeout, maxBuffer: LIMIT,
    windowsHide: true, env: environment() });
}

function translate(error) {
  const text = `${error?.stderr || ''} ${error?.stdout || ''} ${error?.message || ''}`;
  const reason = text.match(/blocked-workspace-(?:kanban-)?([a-z-]+)/u)?.[1];
  if (reason === 'stale-source' || reason === 'source-drift' || reason === 'source-worktree-dirty')
    fail('TASK_SOURCE_CONFLICT', 'The task board changed. Refresh it before editing.');
  if (reason === 'stale-row') fail('TASK_ROW_CONFLICT', 'This task changed. Refresh it before editing.');
  if (reason === 'idempotency-conflict') fail('TASK_IDEMPOTENCY_CONFLICT', 'The saved request key is already bound to different task data.');
  if (reason === 'busy') fail('TASK_BUSY', 'Another local task update is finishing. Refresh and try again.');
  if (reason && ['request', 'task-id', 'task-update', 'task-status', 'task-priority', 'cell-value'].includes(reason))
    fail('TASK_INVALID', 'The requested task update is invalid.');
  fail('TASK_OWNER_UNAVAILABLE', 'The local task owner could not provide a current snapshot.');
}

async function owner() {
  try {
    const common = (await localCommand('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], GRAPH_CHECKOUT)).stdout.trim();
    if (!path.isAbsolute(common) || path.basename(common) !== '.git') throw new Error('repository layout');
    const graphRoot = path.dirname(common);
    const configured = (await localCommand('git', ['config', '--local', '--get-all', 'agentic-os.workspaceOwnerRoot'], graphRoot)).stdout.trim();
    if (!configured || configured.includes('\n') || configured.includes('\r') || path.isAbsolute(configured))
      fail('TASK_OWNER_UNAVAILABLE', 'Local task owner is not configured in this repository.');
    const ownerRoot = path.resolve(graphRoot, configured);
    if (await realpath(ownerRoot) !== ownerRoot || (await stat(ownerRoot)).isDirectory() !== true)
      fail('TASK_OWNER_UNAVAILABLE', 'The configured local task owner is unavailable.');
    const top = (await localCommand('git', ['rev-parse', '--show-toplevel'], ownerRoot)).stdout.trim();
    if (await realpath(top) !== ownerRoot) fail('TASK_OWNER_UNAVAILABLE', 'The configured path is not a repository root.');
    const cli = path.join(GRAPH_CHECKOUT, 'node_modules', 'agentic-os', 'bin', 'agentic-os.mjs');
    if (!(await stat(cli)).isFile()) fail('TASK_OWNER_UNAVAILABLE', 'The pinned local task owner command is unavailable.');
    return { ownerRoot, cli };
  } catch (error) {
    if (error?.code === 'TASK_OWNER_UNAVAILABLE') throw error;
    fail('TASK_OWNER_UNAVAILABLE', 'Local task owner is not configured or available.');
  }
}

async function run(args) {
  const selected = await owner();
  try {
    const { stdout } = await localCommand(process.execPath, [selected.cli, ...args], selected.ownerRoot, 10000);
    const output = stdout.trim();
    if (!output.startsWith('workspace ')) fail('TASK_OWNER_UNAVAILABLE', 'The local task owner returned an invalid snapshot.');
    return JSON.parse(output.slice('workspace '.length));
  } catch (error) {
    if (typeof error?.code === 'string' && error.code.startsWith('TASK_')) throw error;
    translate(error);
  }
}

export async function readWorkspaceKanban() {
  const snapshot = await run(['workspace', 'kanban']);
  if (snapshot?.schema !== 'agentic-os/workspace-kanban-snapshot/v2' || snapshot.status !== 'available'
    || snapshot.grantsAuthority !== false) fail('TASK_OWNER_UNAVAILABLE', 'The local task owner returned an unsupported snapshot.');
  return snapshot;
}

export function validateUpdate(request) {
  const keys = ['expectedRowRevision', 'expectedSourceRevision', 'id', 'idempotencyKey', 'operation', 'patch'];
  if (!request || typeof request !== 'object' || Array.isArray(request)
    || Object.keys(request).sort().join('\0') !== keys.sort().join('\0') || request.operation !== 'update'
    || !TASK_ID.test(request.id ?? '') || !SHA.test(request.expectedSourceRevision ?? '')
    || !/^[a-f0-9]{64}$/u.test(request.expectedRowRevision ?? '')
    || typeof request.idempotencyKey !== 'string' || request.idempotencyKey.length < 16
    || request.idempotencyKey.length > 128 || /[^A-Za-z0-9._:-]/u.test(request.idempotencyKey))
    fail('TASK_INVALID', 'A revision-bound task update is required.');
  const patch = request.patch;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).length !== 1)
    fail('TASK_INVALID', 'Update one task status or priority at a time.');
  const [field] = Object.keys(patch);
  if (field === 'status' && STATUSES.has(patch.status)) return;
  if (field === 'priority' && Number.isSafeInteger(patch.priority) && patch.priority >= 0 && patch.priority <= 5) return;
  fail('TASK_INVALID', 'The requested task status or priority is invalid.');
}

export async function updateWorkspaceKanbanTask(request) {
  validateUpdate(request);
  const bytes = Buffer.from(JSON.stringify(request));
  if (bytes.length > 16384) fail('TASK_INVALID', 'The task update exceeds its size limit.');
  const directory = await mkdtemp(path.join(TEMP_ROOT, 'agentic-graph-kanban-'));
  try {
    const input = path.join(directory, 'request.json');
    await writeFile(input, bytes, { flag: 'wx', mode: 0o600 });
    const receipt = await run(['workspace', 'kanban', 'task', `--input=${input}`]);
    if (receipt?.status !== 'committed' || receipt.operation !== 'update' || receipt.id !== request.id
      || receipt.grantsAuthority !== false || !SHA.test(receipt.sourceRevision ?? ''))
      fail('TASK_OWNER_UNAVAILABLE', 'The local task owner returned an invalid write receipt.');
    return receipt;
  } finally { await rm(directory, { recursive: true, force: true }); }
}
