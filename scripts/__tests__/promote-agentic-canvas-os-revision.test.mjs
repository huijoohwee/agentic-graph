import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { load } from 'js-yaml'
import { readContract } from '../collaboration-contract.mjs'
import {
  REQUIRED_CHECKS,
  replaceAuthorityEnrollmentRuntimeRevision,
  replaceAuthorityWorkflowRuntimeRevision,
  replaceIntegrationRuntimeRevision,
  replaceRuntimeDocsRevision,
  selectPromotionCandidate,
} from '../promote-agentic-canvas-os-revision.mjs'

const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const workflow = fs.readFileSync(
  path.resolve(repoRoot, '.github', 'workflows', 'promote-agentic-canvas-os.yml'),
  'utf8',
)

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
  assert.equal(
    replaceAuthorityWorkflowRuntimeRevision(workflow, current, next),
    `      ref: ${next}\n`,
  )
  assert.equal(
    replaceAuthorityEnrollmentRuntimeRevision(enrollment, current, next),
    `Pinned to the Graph dependency revision \`${next}\`.\n`,
  )
})

test('authority pin promotion fails closed on missing, mismatched, or duplicate bindings', () => {
  const current = 'a'.repeat(40), next = 'b'.repeat(40)
  assert.throws(
    () => replaceAuthorityWorkflowRuntimeRevision('      ref: missing\n', current, next),
    /authority workflow runtime pin/,
  )
  assert.throws(
    () => replaceAuthorityWorkflowRuntimeRevision(`      ref: ${next}\n`, current, next),
    /authority workflow runtime pin/,
  )
  assert.throws(
    () => replaceAuthorityWorkflowRuntimeRevision(`      ref: ${current}\n      ref: ${current}\n`, current, next),
    /authority workflow runtime pin/,
  )
  assert.throws(
    () => replaceAuthorityEnrollmentRuntimeRevision('missing', current, next),
    /not uniquely addressable/,
  )
  assert.throws(
    () => replaceAuthorityEnrollmentRuntimeRevision(`Graph dependency revision \`${next}\``, current, next),
    /not uniquely addressable/,
  )
  const binding = `Graph dependency revision \`${current}\``
  assert.throws(
    () => replaceAuthorityEnrollmentRuntimeRevision(`${binding}\n${binding}\n`, current, next),
    /appears more than once/,
  )
})

test('docs promotion requires the exact protected Agentic Canvas OS checks', () => {
  assert.deepEqual(REQUIRED_CHECKS, [
    'test',
    'budgets',
  ])
})

test('docs promoter uses a low-cost sibling checkout and skips unchanged installs', () => {
  const detectIndex = workflow.indexOf('name: Detect pending docs revision')
  const installIndex = workflow.indexOf('name: Install dependencies')
  assert.ok(detectIndex >= 0)
  assert.ok(detectIndex < installIndex)
  assert.match(workflow, /cron: '17 3 \* \* \*'/)
  assert.ok(load(workflow).on.workflow_dispatch !== undefined,
    'maintainers can advance the exact source pin without waiting for the daily schedule')
  assert.equal(load(workflow).jobs.promote.if, "github.ref == 'refs/heads/main'",
    'manual dispatch must use protected main as its source')
  assert.match(workflow, /runs-on: ubuntu-slim/)
  assert.match(
    workflow,
    /timeout-minutes: 15\s+env:\s+NODE_OPTIONS: --max-old-space-size=4096\s+steps:/,
  )
  assert.match(workflow, /permissions:\s*\n\s+contents: read/)
  assert.match(workflow, /name: Checkout agentic-graph main[\s\S]*?path: agentic-graph/)
  assert.match(workflow, /git ls-remote "\$repository" refs\/heads\/main/)
  assert.match(
    workflow,
    /name: Install dependencies[\s\S]*?if: steps\.pending\.outputs\.changed == 'true'[\s\S]*?working-directory: agentic-graph/,
  )
  assert.match(workflow, /git -C \.\.\/agentic-os rev-parse HEAD/)
  assert.doesNotMatch(workflow, /cache: npm/)
})

test('docs promoter binds its branch to the docs and base revisions and coalesces exact open retries', () => {
  assert.match(
    workflow,
    /branch="agent\/automation-\$\{DOCS_REVISION:0:12\}-\$\{base_sha:0:12\}\/runtime-readiness"/,
  )
  assert.match(workflow, /git ls-remote --exit-code --heads origin "\$branch"/)
  assert.match(workflow, /gh pr list --state open --head "\$branch"/)
  assert.match(workflow, /promotion branch exists without one open pull request verified by the promoter/)
  assert.doesNotMatch(workflow, /branch="agent\/automation\/agentic-canvas-os-/)
  assert.doesNotMatch(workflow, /branch="agent\/automation\/runtime-readiness"/)
  assert.match(
    workflow,
    /git add docs\/runtime-readiness-contract\.md package\.json package-lock\.json \.github\/workflows\/integration\.yml \.github\/workflows\/adlc-authority\.yml docs\/documents\/agentic-graph-adlc-authority-enrollment-prd-tad-adr-mvp-gtm\.md/,
  )
})


test('docs validation installs its own locked dependencies after the exact checkout', () => {
  const steps = load(workflow).jobs.promote.steps
  const checkout = steps.findIndex(step => step.with?.repository === 'huijoohwee/agentic-os')
  const install = steps.findIndex(step => step['working-directory'] === 'agentic-os' && /^npm ci(?: |$)/.test(step.run || ''))
  const validation = steps.findIndex(step => step.run?.includes('npm --prefix ../agentic-os run evals'))
  assert.ok(checkout >= 0 && install > checkout && validation > install,
    'docs checks need the dependency tree from the exact checked-out lockfile')
  assert.equal(steps[checkout].with.ref, '${{ steps.promotion.outputs.revision }}')
  for (const index of [checkout, install, validation]) {
    assert.equal(steps[index].if, "steps.promotion.outputs.changed == 'true'",
      'an unchanged pin must not install or validate a sibling checkout')
    assert.notEqual(steps[index]['continue-on-error'], true)
  }
  assert.equal(steps[install].run, 'npm ci --ignore-scripts --no-audit --no-fund')
})

test('promotion reuses one owned pull request and rejects duplicate or human scope claims', async () => {
  const contract = await readContract()
  const repository = 'huijoohwee/agentic-graph'
  const base = 'a'.repeat(40)
  const target = 'b'.repeat(12)
  const body = [
    '---',
    'action: /change',
    'scope: "#runtime.readiness"',
    'actor: "@agentic-docs-promoter"',
    `base_sha: "${base}"`,
    '---',
    '',
  ].join('\n')
  const candidate = {
    number: 10,
    title: `Promote Agentic Canvas OS ${target}`,
    body,
    head: { ref: `agent/automation-${target}-${base.slice(0, 12)}/runtime-readiness`, repo: { full_name: repository } },
    base: { ref: 'main' },
  }
  assert.equal(selectPromotionCandidate([], contract, repository), null)
  assert.deepEqual(selectPromotionCandidate([candidate], contract, repository), { pull: candidate, target, base })
  assert.throws(() => selectPromotionCandidate([candidate, { ...candidate, number: 11 }], contract, repository),
    /multiple owners.*#10, #11/)
  const human = { ...candidate, body: body.replace('agentic-docs-promoter', 'human') }
  assert.throws(() => selectPromotionCandidate([human], contract, repository), /held by #10/)
  const fork = { ...candidate, head: { ...candidate.head, repo: { full_name: 'fork/agentic-graph' } } }
  assert.throws(() => selectPromotionCandidate([fork], contract, repository), /held by #10/)
  assert.throws(() => selectPromotionCandidate([{ ...candidate, body: '' }], contract, repository), /held by #10/)
  assert.match(workflow, /git add docs\/runtime-readiness-contract\.md[^\n]+\n[^\n]+--reserve-promotion/)
  assert.match(workflow, /--reserve-promotion[^\n]+\n[\s\S]*git switch -c/)
  assert.equal([...workflow.matchAll(/gh pr merge .*--match-head-commit/g)].length, 2)
})
