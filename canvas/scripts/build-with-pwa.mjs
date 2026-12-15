import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const canvasRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repositoryRoot = resolve(canvasRoot, '..')
const viteCli = resolve(repositoryRoot, 'node_modules/vite/bin/vite.js')
const observeLinuxCiBuilds = process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true'
const gnuTime = '/usr/bin/time'

function readCgroupValue(name) {
  try { return readFileSync(`/sys/fs/cgroup/${name}`, 'utf8').trim() || null } catch { return null }
}

function readCgroupEvents() {
  const raw = readCgroupValue('memory.events')
  if (!raw) return null
  return Object.fromEntries(raw.split(/\r?\n/u).map(line => {
    const [name, count] = line.trim().split(/\s+/u)
    return [name, Number(count)]
  }).filter(([name, count]) => name && Number.isSafeInteger(count)))
}


for (const phase of ['app', 'finalize']) {
  const timed = observeLinuxCiBuilds && existsSync(gnuTime)
  const executable = timed ? gnuTime : process.execPath
  const args = timed
    ? ['-v', process.execPath, viteCli, 'build', '--configLoader', 'runner']
    : [viteCli, 'build', '--configLoader', 'runner']
  const beforeEvents = observeLinuxCiBuilds ? readCgroupEvents() : null
  const beforeMemoryPeak = observeLinuxCiBuilds ? readCgroupValue('memory.peak') : null
  const startedAt = process.hrtime.bigint()
  const result = spawnSync(executable, args, {
    cwd: canvasRoot,
    env: { ...process.env, AGENTIC_GRAPH_PWA_BUILD_PHASE: phase },
    stdio: 'inherit',
  })
  if (observeLinuxCiBuilds) {
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000
    console.info(`[agentic-graph] Vite ${phase} resource observation ${JSON.stringify({
      elapsedMs: Math.round(elapsedMs),
      timed,
      status: result.status,
      signal: result.signal,
      spawnError: result.error?.message,
      cgroupMemoryLimitBytes: readCgroupValue('memory.max'),
      cgroupMemoryPeakBytesBefore: beforeMemoryPeak,
      cgroupMemoryPeakBytesAfter: readCgroupValue('memory.peak'),
      cgroupMemoryEventsBefore: beforeEvents,
      cgroupMemoryEventsAfter: readCgroupEvents(),
    })}`)
  }
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`Vite ${phase} failed: status=${result.status}, signal=${result.signal ?? 'none'}`)
  }
}
