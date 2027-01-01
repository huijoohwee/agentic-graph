import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { readContract, selectAffectedCommands } from '../collaboration-contract.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const self = 'scripts/__tests__/presentation-test-coverage.test.mjs'
const contract = await readContract()
const command = contract.ci_scopes.presentation_export.commands.at(-1)
const wired = command.filter(argument => argument.endsWith('.test.mjs'))
const owned = Object.entries({
  'grph-shared/__tests__': /^(?:presentation-|document-|markdown-office-)/u,
  'mcp/__tests__': /^export-/u,
  'scripts/__tests__': /^export-/u,
}).flatMap(([directory, name]) => fs.readdirSync(path.join(root, directory))
  .filter(file => name.test(file) && file.endsWith('.test.mjs')).map(file => `${directory}/${file}`))

test('CI runs every slide, document and export test', () => {
  assert.ok(owned.length > 0)
  assert.deepEqual([...wired].sort(), [...owned, self].sort(), 'list every test in ci_scopes.presentation_export')
  assert.deepEqual(contract.ci_scopes.presentation_export.commands[0], ['npm', '--prefix', 'grph-shared', 'run', 'build'],
    'the tests read grph-shared/dist, so it must be built from the changed sources first')
})

test('a change to any source of a slide, document or export test selects the tests', async () => {
  // The tests import built files; follow them back to the sources they are built from.
  const builtToSource = {
    name: 'built-to-source',
    setup: ({ onResolve }) => onResolve({ filter: /(?:^|\/)dist\/.*\.js$/ }, ({ path: target, resolveDir }) => {
      const file = path.resolve(resolveDir, target)
      const shared = path.join(root, 'grph-shared', 'dist') + path.sep
      if (!file.startsWith(shared)) return undefined
      return { path: path.join(root, 'grph-shared', 'src', file.slice(shared.length).replace(/\.js$/u, '.ts')) }
    }),
  }
  const { metafile } = await build({ absWorkingDir: root, entryPoints: owned, bundle: true, write: false, metafile: true,
    outdir: 'unused', platform: 'node', format: 'esm', packages: 'external', logLevel: 'silent', plugins: [builtToSource] })
  const inputs = Object.keys(metafile.inputs)
  assert.ok(inputs.includes('grph-shared/src/presentation/slideSource.ts'), 'built files must resolve to their sources')
  // The bundler cannot see a file that a test reads by path, or the server that one test starts.
  for (const file of owned) {
    for (const [, source] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/new URL\(['"](?:\.\.\/)+([\w-]+\/[\w./-]+)['"]/gu))
      if (fs.existsSync(path.join(root, source))) inputs.push(source)
  }
  assert.ok(inputs.includes('canvas/src/styles/shared-ui-profile.css'), 'files read by path must be found')
  inputs.push('mcp/server.js', 'mcp/local-tool-contract.js')
  const missing = inputs.filter(file => !selectAffectedCommands([file], contract).commands.includes(command)).sort()
  assert.deepEqual(missing, [], 'add these inputs to ci_scopes.presentation_export roots')
})
