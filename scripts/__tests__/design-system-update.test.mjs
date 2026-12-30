import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const run = (cwd, ...args) => execFileSync(process.execPath, args, { cwd, encoding: 'utf8' })
const temporary = t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'graph-design-system-update-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('the runtime token data and its hash follow the copied Design System profiles', t => {
  const copy = temporary(t), script = 'scripts/derive-design-runtime-profile.mjs', ui = 'grph-shared/src/ui/'
  const files = ['fontStacks.js', 'design-runtime-profile.json', 'graph-profile.json', 'graph-profile.pin.json', 'shared-ui-profile.json']
  for (const file of [script, 'grph-shared/package.json', ...files.map(name => ui + name)]) cpSync(path.join(root, file), path.join(copy, file))
  const read = name => readFileSync(path.join(copy, ui, name), 'utf8')
  run(copy, script)
  for (const name of files) assert.equal(read(name), readFileSync(path.join(root, ui, name), 'utf8'), `${name} is out of date; run node ${script}`)

  const shared = JSON.parse(read('shared-ui-profile.json')), pin = JSON.parse(read('graph-profile.pin.json'))
  shared.tokens.push({ key: 'test.added', cssVar: '--agentic-test-added', type: 'dimension', value: '3px' })
  writeFileSync(path.join(copy, ui, 'shared-ui-profile.json'), JSON.stringify(shared))
  run(copy, script)
  const runtime = read('design-runtime-profile.json')
  assert.deepEqual(JSON.parse(runtime).values['--agentic-test-added'], ['3px'])
  pin.profile.runtimeSha256 = `sha256:${createHash('sha256').update(runtime).digest('hex')}`
  assert.deepEqual(JSON.parse(read('graph-profile.pin.json')), pin)
})

// Agentic Commerce rebuilds this view from Graph main, so versions that cannot build it must not get there.
test('the embedded data view builds from the installed Design System and Base versions', t => {
  const { outputs } = JSON.parse(run(root, 'canvas/scripts/build-data-view-adapter.mjs', '--out-dir', path.join(temporary(t), 'view')))
  assert.deepEqual(outputs.map(output => output.path).sort(), ['graph-data-view.css', 'graph-data-view.js', 'graph-ui-tokens.css'])
})
