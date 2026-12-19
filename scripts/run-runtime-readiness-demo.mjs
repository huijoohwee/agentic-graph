import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const graphRoot = repoRoot
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const result = spawnSync(npm, [
  'run', 'dev:docs', '--workspace=@agentic-graph/canvas', '--', ...process.argv.slice(2),
], {
  cwd: repoRoot,
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
