import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import {
  readRuntimeDocsBinding,
  replaceAuthorityEnrollmentRuntimeRevision,
  replaceAuthorityWorkflowRuntimeRevision,
  replaceIntegrationRuntimeRevision,
  replaceRuntimeDocsRevision,
} from '../promote-agentic-canvas-os-revision.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const retiredWorkflow = path.resolve(repoRoot, '.github', 'workflows', 'promote-agentic-canvas-os.yml')
const adapter = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'promote-agentic-canvas-os-revision.mjs'), 'utf8')

test('docs promotion replaces only the exact immutable dependency ref', () => {
  const current = 'a'.repeat(40)
  const next = 'b'.repeat(40)
  const source = `docs_dependency:\n  ref: "${current}"\nproof: "${current}"\n`
  const result = replaceRuntimeDocsRevision(source, current, next)
  assert.match(result, new RegExp(`ref: "${next}"`))
  assert.match(result, new RegExp(`proof: "${current}"`))
})

test('docs promotion fails closed when the ref is missing or duplicated', () => {
  const current = 'a'.repeat(40)
  assert.throws(() => replaceRuntimeDocsRevision('missing', current, 'b'.repeat(40)), /not uniquely addressable/)
  const line = `  ref: "${current}"`
  assert.throws(() => replaceRuntimeDocsRevision(`${line}\n${line}\n`, current, 'b'.repeat(40)), /more than once/)
})

test('central adapter reads one exact Agentic OS binding from the existing runtime contract', () => {
  const current = 'a'.repeat(40)
  const source = `docs_dependency:\n  repository: "https://github.com/huijoohwee/agentic-os.git"\n  ref: "${current}"\n  root_env: "AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_ROOT"\nother:\n  ref: "${current}"\n`
  assert.deepEqual(readRuntimeDocsBinding(source), { repository: 'huijoohwee/agentic-os', revision: current })
  assert.throws(() => readRuntimeDocsBinding(source.replace('docs_dependency:', 'docs_dependency:\ndocs_dependency:')),
    /section must appear exactly once/)
  assert.throws(() => readRuntimeDocsBinding(source.replace('agentic-os.git', 'another.git')),
    /must bind one exact Agentic OS repository/)
  assert.throws(() => readRuntimeDocsBinding(source.replace(`ref: "${current}"`, 'ref: latest')),
    /must bind one exact Agentic OS repository/)
})

test('promotion advances the CI runtime and both reusable actions with the docs pin', () => {
  const current = 'a'.repeat(40), next = 'b'.repeat(40)
  const source = [
    `      DOC_SYNC_OS_REVISION: ${current}`,
    `        uses: huijoohwee/agentic-os/.github/actions/owner-reuse@${current}`,
    `        uses: huijoohwee/agentic-os/.github/actions/fleet-reuse@${current}`,
    `        uses: another/action@${current}`,
  ].join('\n')
  const updated = replaceIntegrationRuntimeRevision(source, current, next)
  assert.equal(updated.split(next).length - 1, 3)
  assert.match(updated, new RegExp(`another/action@${current}`))
  assert.throws(() => replaceIntegrationRuntimeRevision(source.replace('fleet-reuse', 'missing'), current, next), /runtime pins/)
  assert.throws(() => replaceIntegrationRuntimeRevision(source + `\n      DOC_SYNC_OS_REVISION: ${current}`, current, next), /runtime pins/)
  assert.throws(() => replaceIntegrationRuntimeRevision(source.replace(current, next), current, next), /runtime pins/)
})

test('promotion advances the authority workflow and enrollment doc with the docs pin', () => {
  const current = 'a'.repeat(40), next = 'b'.repeat(40)
  const workflow = `      ref: ${current}\n`
  const enrollment = `Pinned to the Graph dependency revision \`${current}\`.\n`
  assert.equal(replaceAuthorityWorkflowRuntimeRevision(workflow, current, next), `      ref: ${next}\n`)
  assert.equal(
    replaceAuthorityEnrollmentRuntimeRevision(enrollment, current, next),
    `Pinned to the Graph dependency revision \`${next}\`.\n`,
  )
})

test('authority pin promotion fails closed on missing, mismatched, or duplicate bindings', () => {
  const current = 'a'.repeat(40), next = 'b'.repeat(40)
  assert.throws(() => replaceAuthorityWorkflowRuntimeRevision('      ref: missing\n', current, next), /authority workflow runtime pin/)
  assert.throws(() => replaceAuthorityWorkflowRuntimeRevision(`      ref: ${next}\n`, current, next), /authority workflow runtime pin/)
  assert.throws(() => replaceAuthorityWorkflowRuntimeRevision(`      ref: ${current}\n      ref: ${current}\n`, current, next), /authority workflow runtime pin/)
  assert.throws(() => replaceAuthorityEnrollmentRuntimeRevision('missing', current, next), /not uniquely addressable/)
  assert.throws(() => replaceAuthorityEnrollmentRuntimeRevision(`Graph dependency revision \`${next}\``, current, next), /not uniquely addressable/)
  const binding = `Graph dependency revision \`${current}\``
  assert.throws(() => replaceAuthorityEnrollmentRuntimeRevision(`${binding}\n${binding}\n`, current, next), /appears more than once/)
})

test('Graph retains one preparation adapter and has no local scheduled publisher', () => {
  assert.equal(fs.existsSync(retiredWorkflow), false)
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
  assert.equal(Object.hasOwn(manifest.scripts, 'runtime:docs-dependency:promote'), false)
  assert.match(adapter, /--prepare-central/)
  assert.doesNotMatch(adapter, /HUIJOOHWEE_PUSH_TOKEN|gh[^\n]*pr (?:create|merge)/)
})
