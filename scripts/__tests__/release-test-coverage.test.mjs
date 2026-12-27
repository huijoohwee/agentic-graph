import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import YAML from 'yaml'
import { readContract, selectAffectedCommands } from '../collaboration-contract.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const testRoot = 'scripts/__tests__/'
const self = `${testRoot}release-test-coverage.test.mjs`
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const isFile = file => fs.statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile() === true
const contract = await readContract()
const releaseCommand = contract.ci_scopes.release_tests.commands.at(-1)
const releaseTests = releaseCommand.filter(argument => argument.startsWith(testRoot))

test('CI runs every release step test and every test that reads a release workflow', () => {
  const { scripts } = JSON.parse(read('package.json'))
  const seen = new Set()
  const expand = command => command + [...command.matchAll(/npm run (?:--silent )?([\w:.-]+)/gu)].map(([, name]) => {
    if (seen.has(name) || !scripts[name]) return ''
    seen.add(name)
    return `\n${expand(scripts[name])}`
  }).join('')
  const executed = [scripts['ci:integration'], ...Object.values(contract.ci_scopes)
    .flatMap(scope => scope.commands.map(command => command.join(' ')))].map(expand).join('\n')
  const releaseSteps = Object.values(YAML.parse(read('.github/workflows/release.yml')).jobs).flatMap(job => job.steps ?? [])
  const stepTests = releaseSteps.flatMap(step => step.run?.match(/scripts\/__tests__\/[\w.-]+\.test\.mjs/gu) ?? [])
  assert.ok(stepTests.length > 0)
  for (const file of stepTests) assert.ok(releaseTests.includes(file), `${file} runs in release.yml but not in ci_scopes.release_tests`)
  const workflows = [...contract.deployment.allowed_workflows, '.github/workflows/production-release-recovery.yml']
    .map(file => path.posix.basename(file))
  for (const name of fs.readdirSync(path.join(root, testRoot)).filter(file => file.endsWith('.test.mjs'))) {
    const file = testRoot + name
    if (!workflows.some(workflow => read(file).includes(workflow))) continue
    assert.ok(executed.includes(file) || releaseTests.some(owner => read(owner).includes(`'./${name}'`)),
      `${file} reads a release workflow but no CI command runs it`)
  }
})

test('a change to any source input of a release test selects that test', async () => {
  const bundle = async entryPoints => Object.keys((await build({ absWorkingDir: root, entryPoints, bundle: true,
    write: false, metafile: true, outdir: 'unused', platform: 'node', format: 'esm', packages: 'external',
    tsconfig: 'canvas/tsconfig.json', logLevel: 'silent' })).metafile.inputs)
  const inputs = new Set(await bundle(releaseTests))
  // Browser and child-process fixtures import app sources from strings that the bundler cannot follow.
  const embedded = [...inputs].filter(file => file.startsWith(testRoot)).flatMap(file =>
    [...read(file).matchAll(/from '\.\/((?:canvas|scripts|cloudflare)\/[^']+)'/gu)].map(([, source]) => {
      const resolved = ['', '.tsx', '.ts'].map(extension => source + extension).find(isFile)
      assert.ok(resolved, `${file} imports ${source}, which does not exist`)
      return resolved
    }))
  assert.ok(embedded.includes('canvas/src/features/markdown-workspace/MarkdownFileTreeRowButton.tsx'))
  for (const file of await bundle(embedded)) inputs.add(file)
  for (const file of [...inputs].filter(file => file.startsWith(testRoot) && file !== self)) {
    for (const [, source] of read(file).matchAll(/['"`](?:\.\.\/)*((?:\.github|canvas|cloudflare|config|scripts)\/[\w./-]+)['"`]/gu)) {
      if (isFile(source)) inputs.add(source)
      else if (source.endsWith('/') && fs.existsSync(path.join(root, source))) inputs.add(`${source}added-file`)
    }
  }
  // The installed design system, browser driver and bundler change through these manifests.
  for (const file of ['package.json', 'package-lock.json', 'canvas/package.json']) inputs.add(file)
  // Ignored build output such as grph-shared/dist is derived from tracked sources.
  const missing = [...inputs].filter(file => !/(?:^|\/)(?:dist|node_modules)\//u.test(file)
    && !selectAffectedCommands([file], contract).commands.includes(releaseCommand)).sort()
  assert.deepEqual(missing, [], 'add these inputs to ci_scopes.release_tests roots')
})
