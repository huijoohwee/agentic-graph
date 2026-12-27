import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import './production-release-dependency-install.test.mjs'
import './seed-storage-local-api.test.mjs'
import YAML from 'yaml'
import { assertRemoteRevisionAuthority } from '../immutable-release-manifest.mjs'
import { classifyServiceWorkerReleaseTransition } from '../service-worker-release-transition.mjs'
import { seedReturningUserCacheProof } from '../service-worker-upgrade-cache-proof.mjs'
import {
  assertCandidatePagesAttribution,
  normalizeTransportInstant,
} from '../verify-production-release-transports.mjs'
const repoRoot = path.resolve(import.meta.dirname, '..', '..')
const integrationWorkflow = fs.readFileSync(path.resolve(repoRoot, '.github', 'workflows', 'integration.yml'), 'utf8')
const releaseWorkflow = fs.readFileSync(path.resolve(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8'); const bootstrapWorkflow = fs.readFileSync(path.resolve(repoRoot, '.github', 'workflows', 'travel-mesh-bootstrap.yml'), 'utf8'); const bootstrapScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'travel-mesh-bootstrap.mjs'), 'utf8'); const bootstrapAuthorization = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'travel-mesh-bootstrap-authorization.mjs'), 'utf8')
const releaseSmoke = fs.readFileSync(path.resolve(repoRoot, '.github', 'workflows', 'smoke-test.sh'), 'utf8')
const agentReadySmoke = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'check-agent-ready.mjs'), 'utf8')
const docsSeedScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'seed-storage-docs-to-cloudflare.mjs'), 'utf8')
const docsSeedLibrary = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'lib', 'seed-storage-documents-d1.mjs'), 'utf8')
const pagesFunctionsBuildScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'build-pages-functions-worker.mjs'), 'utf8')
const agentReadyFunction = fs.readFileSync(path.resolve(repoRoot, 'cloudflare', 'pages', 'agentic-graph-agent-ready.mjs'), 'utf8'); const storageOriginSources = [fs.readFileSync(path.resolve(repoRoot, 'cloudflare', 'pages', 'agentic-graph-agent-ready-shared.mjs'), 'utf8'), fs.readFileSync(path.resolve(repoRoot, 'docs', 'documents', 'agentic-graph-api-document.md'), 'utf8'), fs.readFileSync(path.resolve(repoRoot, 'docs', 'documents', 'agentic-graph-cross-repo-publish-topology.md'), 'utf8')]
const pagesDeploymentScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'pages-production-deployment.mjs'), 'utf8'); const productionFidelityScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'verify-production-fidelity.mjs'), 'utf8')
const productionServiceWorkerUpgradeScript = ['verify-production-service-worker-upgrade.mjs', 'production-service-worker-profile.mjs'].map(file => fs.readFileSync(path.resolve(repoRoot, 'scripts', file), 'utf8')).join('\n')
const productionServiceWorkerRegistrationProof = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'production-service-worker-registration-proof.mjs'), 'utf8')
const serviceWorkerUpgradeCacheProofScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'service-worker-upgrade-cache-proof.mjs'), 'utf8')
const serviceWorkerReleaseTransitionScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'service-worker-release-transition.mjs'), 'utf8')
const productionMirrorArtifactScript = [
  'production-mirror-artifact.mjs',
  'production-mirror-artifact-deletions.mjs',
].map(filename => fs.readFileSync(path.resolve(repoRoot, 'scripts', filename), 'utf8')).join('\n')
const gameModeSourceAuthorityScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'check-game-fps-readiness.mjs'), 'utf8')
const protectedMainAuthorityScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'assert-protected-main-release-authority.mjs'), 'utf8')
const productionAuthorizationScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'production-release-authorization.mjs'), 'utf8')
const productionLifecycleScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'production-release-lifecycle.mjs'), 'utf8')
const productionTerminalAuthorizationScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'production-terminal-authorization.mjs'), 'utf8')
const productionMirrorObserverScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'observe-production-mirror-identity.mjs'), 'utf8')
const productionReleaseTransportScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'verify-production-release-transports.mjs'), 'utf8')
const packageScripts = JSON.parse(fs.readFileSync(path.resolve(repoRoot, 'package.json'), 'utf8')).scripts
const assertAllMatch = (source, patterns) => patterns.forEach(pattern => assert.match(source, pattern))
const assertNoneMatch = (source, patterns) => patterns.forEach(pattern => assert.doesNotMatch(source, pattern))
const assertIncludes = (source, fragments) => fragments.forEach(fragment => assert.ok(source.includes(fragment), `expected source to include ${fragment}`))
const assertExcludes = (source, fragments) => fragments.forEach(fragment => assert.ok(!source.includes(fragment), `expected source to exclude ${fragment}`))
const assertInOrder = (source, markers) => {
  let previousIndex = -1
  for (const marker of markers) {
    const index = source.indexOf(marker, previousIndex + 1)
    assert.ok(index > previousIndex, `expected ${marker} after the preceding release boundary`)
    previousIndex = index
  }
}
const workflowJob = name => {
  const start = releaseWorkflow.indexOf(`\n  ${name}:`); const relativeEnd = releaseWorkflow.slice(start + 1).search(/\n  [A-Za-z0-9_-]+:/)
  return releaseWorkflow.slice(start, relativeEnd === -1 ? undefined : start + 1 + relativeEnd)
}
const workflowStep = (job, name) => { const start = job.indexOf(`name: ${name}`); const next = job.indexOf('\n      - name:', start + 1); return job.slice(start, next === -1 ? undefined : next) }
test('integration isolates protected merge and main checks by exact revision', () => {
  assertAllMatch(integrationWorkflow, [ /group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event\.pull_request\.number \|\| github\.sha \}\}/, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/, ])
  assertNoneMatch(integrationWorkflow, [ /group: integration-\$\{\{ github\.event\.pull_request\.number \|\| github\.ref \}\}/, /cancel-in-progress: true/, ])
})
test('production release rejects a stale delayed protected-main event', () => {
  const currentMain = 'a'.repeat(40)
  assert.deepEqual(
    assertRemoteRevisionAuthority({
      sourceRevision: currentMain,
      remoteRevision: currentMain,
      targetRef: 'refs/heads/main',
    }),
    {
      sourceRevision: currentMain,
      remoteRevision: currentMain,
      targetRef: 'refs/heads/main',
    },
  )
  assert.throws(
    () => assertRemoteRevisionAuthority({
      sourceRevision: 'b'.repeat(40),
      remoteRevision: currentMain,
      targetRef: 'refs/heads/main',
    }),
    /release source revision .* is stale; remote refs\/heads\/main is/,
  )
  assert.throws(
    () => assertRemoteRevisionAuthority({
      sourceRevision: '0'.repeat(40),
      remoteRevision: currentMain,
      targetRef: 'refs/heads/main',
    }),
    /release source revision must be an exact lowercase 40-character Git commit SHA/,
  )
  assertAllMatch(protectedMainAuthorityScript, [ /remote = 'origin'/, /readRemoteRevision\(\{\s*remote,\s*targetRef: PROTECTED_MAIN_REF,\s*cwd,/, /assertRemoteRevisionAuthority\(\{/, ])
  assertNoneMatch(protectedMainAuthorityScript, [/SHA_PATTERN|ZERO_SHA|requireRevision/])
  assert.equal(
    packageScripts['release:main-authority:check'],
    'node ./scripts/assert-protected-main-release-authority.mjs',
  )
})
test('integration forbids alternate standalone Game Mode and XR Physics source owners', () => {
  assert.equal(packageScripts['game-mode:source-authority'], 'node ./scripts/check-game-fps-readiness.mjs')
  assert.match(packageScripts['conflict:source'], /^npm run game-mode:source-authority && /)
  assertAllMatch(gameModeSourceAuthorityScript, [ /authorityExecutableRoots/, /deletedStandaloneMarkers/, /workspaceSeedPaths/, /declaresStandaloneXrWorld/, /assertGameFpsThreeOwnership\(\{ featureSources, productionSources \}\)/, /xrPhysicsThreeOwners/,
    /__pbt__\|__tests__\|fixtures\|test\|tests/, ])
})
test('GitHub workflows pin Node 24 actions to immutable revisions', () => {
  const workflowRoot = path.resolve(repoRoot, '.github', 'workflows')
  const actionUses = fs.readdirSync(workflowRoot)
    .filter(fileName => fileName.endsWith('.yml') || fileName.endsWith('.yaml'))
    .flatMap(fileName => Object.values(YAML.parse(fs.readFileSync(path.resolve(workflowRoot, fileName), 'utf8')).jobs || {}))
    .flatMap(job => [job, ...(job.steps || [])]).map(step => String(step.uses || ''))
    .filter(uses => uses.startsWith('actions/'))
  assert.ok(actionUses.length > 0)
  for (const uses of actionUses) {
    const [action, revision = ''] = uses.split('@')
    assert.match(revision, /^[0-9a-f]{40}$/, `${action} must use an immutable commit SHA`)
  }
  for (const action of ['checkout', 'setup-node', 'setup-python', 'upload-artifact', 'download-artifact']) {
    assert.ok(actionUses.some(uses => uses.startsWith(`actions/${action}@`)), `${action} workflow action must be present`)
  }
})
test('production release builds the exact localhost-reviewed candidate after source-control preflight', () => {
  const verifyJob = workflowJob('verify'); assertAllMatch(verifyJob, [ /name: Build and sync verified candidate/, /AGENTIC_OS_SOURCE_REVISION: ['"]?\$\{\{ inputs\.source_sha \}\}/, /VITE_AGENTIC_OS_STORAGE_BASE_URL: ['"]?https:\/\/airvio\.co/, /run: npm run pages:build-sync/, /name: Materialize and verify release evidence/, /name: Bind immutable production candidate/, /name: Upload production authorization evidence/, ]); assertNoneMatch(verifyJob, [/run: npm run pages:sync/])
  assertInOrder(verifyJob, ['name: Initialize native release gate trust', 'name: Resolve exact Agentic OS source pin', 'name: Checkout exact Agentic OS source', 'name: Preflight exact Agentic OS source control', 'name: Build and sync verified candidate'])
  const sourcePin = workflowStep(verifyJob, 'Resolve exact Agentic OS source pin'); assertIncludes(sourcePin, ['github:huijoohwee/agentic-os#', 'https://codeload.github.com/huijoohwee/agentic-os/tar.gz/', '^[0-9a-f]{40}$', 'agentic-os must use an exact immutable source pin']); assert.match(sourcePin, /console\.log\(\\?"revision=\\?" \+ revision\)/); assert.doesNotMatch(sourcePin, /process\.stdout\.write/)
  assertIncludes(workflowStep(verifyJob, 'Checkout exact Agentic OS source'), ['repository: huijoohwee/agentic-os', "ref: '${{ steps.agentic_os_source.outputs.revision }}'", 'path: agentic-os-source']); assertIncludes(workflowStep(verifyJob, 'Preflight exact Agentic OS source control'), ['agentic-os-pin.mjs', '--consumer="$GITHUB_WORKSPACE/agentic-graph"', '--source-control'])
})
test('Pages release dependencies use the canonical storage origin', () => {
  assertAllMatch(pagesFunctionsBuildScript, [/process\.env\.AGENTIC_OS_PUBLISH_REPOSITORY_ROOT/])
  assert.match(storageOriginSources[0], /^export const STORAGE_FETCH_ORIGIN = "https:\/\/storage\.airvio\.co";$/m)
  assert.ok(storageOriginSources.slice(1).every(source => source.includes('https://storage.airvio.co')))
  assertNoneMatch(storageOriginSources.join('\n'), [/https:\/\/agentic-graph-storage\.huijoohwee\.workers\.dev/, /https:\/\/agentic-graph-storage\.huijoohwee\.workers\.dev/])
  assertNoneMatch(`${agentReadyFunction}\n${storageOriginSources[0]}`, [/https:\/\/[A-Za-z0-9.-]+\.workers\.dev/])
  assert.equal((agentReadyFunction.match(/\bSTORAGE_FETCH_ORIGIN\b/g) || []).length, 4)
})
test('production release requires an exact reviewed candidate, human environment gate, and retains rollback evidence', () => {
  assertAllMatch(releaseWorkflow, [ /on:\s*\n\s*workflow_dispatch:/, /concurrency:\s*\n\s*group: production-release\s*\n\s*cancel-in-progress: false/,
    /source_sha:/, /local_review_candidate:/, /release_evidence:[\s\S]*required: true/, /environment:\s*\n\s*name: production/, /PRODUCTION_CANDIDATE_DIGEST: ['"]?\$\{\{ needs\.verify\.outputs\.candidate_digest \}\}/,
    /name: Enforce sole deployment ownership/, /runtime:pages:owner-enforce/, /name: Capture current production rollback target/, /name: Publish exact mirror through protected Git PR/, /name: Deploy exact mirror via Wrangler and record Pages attempt/, /name: Capture authoritative candidate deployment/, /runtime:pages:rollback/,
    /name: Determine pre-publication rollback eligibility/, /steps\.rollback_eligibility\.outputs\.eligible == 'true'/, ])
  assertNoneMatch(releaseWorkflow, [/\n\s*push:/, /runtime:pages:capture-current/, /runtime:pages:capture-candidate/])
  assertAllMatch(productionAuthorizationScript, [/agentic-local-review-candidate\/v1/, /agentic-production-release-candidate\/v1/])
  assertAllMatch(productionReleaseTransportScript, [ /canonical_deployment/, /deploymentRunIdentity: String\(detail\.result\?\.deployment_trigger\?\.metadata\?\.commit_message/, /assertCandidatePagesAttribution\(\{/,
    /persistPagesApiEvidence\(\{ observation, evidenceDir, prefix \}\)/, ])
})
test('provider bootstrap is separate, exactly authorized, upgrade-only, and enables release last', () => {
  assertAllMatch(bootstrapWorkflow, [ /workflow_dispatch:/, /environment: production/, /plan_run_id:/, /resume_run_id:/, /secrets\.AGENTIC_OS_AGENT_RUNTIME_BEARER_TOKEN/, /secrets\.AGENTIC_OS_STORAGE_SIGNING_SECRET/, /MARKETPLACE_SERVICE: agentic-marketplace-production/, /TRAVEL_MESH_PROBE_SPEC_JSON: '\[\{"id":"mcp"/, /travel-mesh-bootstrap-plan-\$\{\{ inputs\.source_sha \}\}-\$\{\{ github\.run_id \}\}/, /actions\/runs\/\$run_id/, /\.repository\.full_name == \$repository/, /\.event == "workflow_dispatch"/, /\.head_sha == \$sha/, /\.conclusion/, /artifact_digest/, /sha256sum -c travel-mesh-bootstrap-plan\.sha256/, /Persist resumable bootstrap apply evidence/ ]); assertAllMatch(bootstrapAuthorization, [ /authorize travel-mesh-provider-bootstrap/, /adopted-response-loss/, /provider packet must never contain secret values|must never contain secret values/, /beforeInventoryDigest/ ]); assertAllMatch(bootstrapScript, [ /marketplace.*mcp-shell.*settlement-executor.*net-settlement.*flight-discovery/s, /travel-commerce.*mcp.*operator-gateway.*storage/s, /disable-public-subdomains.*routes-and-custom-domain.*live-probes.*persist-receipt.*enable-release/s, /633355bf-1a52-4085-bd3c-eba4220ff152/, /private-unrouted-secret-free-503-shell/, /requireStableCompleteInventory/, /durable pending bootstrap envelope/, /responseLossAdoptable: id => !\['project-environment-packet', 'live-probes'\]/, /atomicWrite/ ])
  const retiredSecretPrefix = ['KNOW', 'GRPH'].join('')
  const runBodies = [...bootstrapWorkflow.matchAll(/\n\s{8}run: \|\n((?:\s{10}.*(?:\n|$))*)/g)].map(match => match[1]).join('\n'); assert.doesNotMatch(runBodies, /\$\{\{\s*inputs\.(?:source_sha|mode|plan_run_id|resume_run_id|exact_authorization)\s*\}\}/); assert.doesNotMatch(bootstrapWorkflow.slice(0, bootstrapWorkflow.indexOf('name: Bind protected main and private packet')), /secrets\./); assertNoneMatch(`${bootstrapWorkflow}\n${releaseWorkflow}`, [new RegExp(`secrets\\.${retiredSecretPrefix}_(?:AGENT_RUNTIME_BEARER_TOKEN|STORAGE_SIGNING_SECRET)`), /vars\.(?:MARKETPLACE_SERVICE|TRAVEL_(?:COMMERCE_SERVICE|EXPERIENCE_DISCOVERY_SERVICE|FLIGHT_DISCOVERY_SERVICE|MCP_SERVICE|MESH_PROBE_SPEC_JSON|NET_SETTLEMENT_SERVICE|OPERATOR_GATEWAY_SERVICE|OVERFLOW_SERVICE|SETTLEMENT_EXECUTOR_SERVICE|STORAGE_SERVICE))/]); assertNoneMatch(bootstrapWorkflow, [/environment: production\n    env:/, /TRAVEL_MESH_BOOTSTRAP_PLAN_JSON/, /push:/, /pull_request:/, /schedule:/, /repository_dispatch:/]); const deployJob = workflowJob('deploy'); assertInOrder(deployJob, [ 'name: Require completed travel mesh bootstrap before Pages', 'name: Preflight protected travel mesh without mutation', 'name: Publish exact mirror through protected Git PR' ]); assertIncludes(workflowStep(deployJob, 'Require completed travel mesh bootstrap before Pages'), [ 'test "$TRAVEL_MESH_RELEASE_ENABLED" = true', 'node ./scripts/travel-mesh-bootstrap.mjs verify' ]); assertExcludes(deployJob, ["if: vars.TRAVEL_MESH_RELEASE_ENABLED == 'true'", "steps.deploy_travel_mesh.outcome == 'skipped'"])
})
test('transport capture normalizes provider timestamps with extra fractional precision', () => {
  assert.equal(normalizeTransportInstant('2026-08-13T22:52:36.924975Z', 'Pages deployment completion'), '2026-08-13T22:52:36.924Z')
})
test('production release bounds transient artifacts and durably retains typed lifecycle receipts', () => {
  const retentionDays = [...releaseWorkflow.matchAll(/retention-days:\s*(\d+)/g)]
    .map(([, days]) => Number(days))
  assert.deepEqual(retentionDays, [1, 90, 90, 1, 90, 1, 7, 90, 90, 90, 90, 90])
  assertAllMatch(releaseWorkflow, [/name: ['"]?production-\$\{\{ inputs\.source_sha \}\}/])
  for (const name of ['immutable-release-manifest', 'production-authorization', 'production-lifecycle', 'production-lifecycle-complete', 'production-release-evidence', 'production-lifecycle-rolled-back', 'production-release-raw']) {
    assert.match(releaseWorkflow, new RegExp(`name: ['"]?${name}-\\$\\{\\{ inputs\\.source_sha \\}\\}`))
  }
})
test('production release records the terminal interaction, protected-environment human, and lifecycle carrier', () => {
  assert.deepEqual(YAML.parse(releaseWorkflow).permissions, { actions: 'read', contents: 'read' })
  assertAllMatch(releaseWorkflow, [ /actions\/runs\/\$\{\{ github\.run_id \}\}\/approvals/, /name: Create neutral release lifecycle receipts/, /name: Record exact human authorization and claim release controller/, /name: Record live verification receipt/, /name: Record publication receipt/, /PRODUCTION_LIFECYCLE_CANDIDATE_DIGEST/,
    /--release-candidate "\$RUNNER_TEMP\/production-authorization\/production-release-candidate\.json"/, /--local-review "\$RUNNER_TEMP\/production-authorization\/local-review-candidate\.json"/, ])
  assertAllMatch(productionLifecycleScript, [ /production-release-lifecycle-contract\.mjs/, /contracts\/production-release-lifecycle\.v1\.schema\.json/, /contracts\/production-release-lifecycle\.v2\.schema\.json/, /production release requires exactly one authenticated human approval/, /protected environment authorization drifted from the prepared candidate digest/, ])
  assertNoneMatch(productionLifecycleScript, [ /scripts\/collaborative-release-lifecycle-contract\.mjs/,
    /docs\/schemas\/collaborative-release-lifecycle\.v[12]\.schema\.json/, ])
  assert.equal(packageScripts['production:authorize'], 'node ./scripts/production-terminal-authorization.mjs'); assert.match(packageScripts['test:publish-sync:contract'], /scripts\/__tests__\/production-release-lifecycle-contract\.test\.mjs/)
  assertAllMatch(productionTerminalAuthorizationScript, [ /requires an interactive terminal/, /createProductionAuthorizationPrompt/, /formatProductionAuthorizationPrompt/, /prepareAuthorizationPromptInteraction/,
    /finalizeAuthorizationPromptInteraction/, /extractAuthorizationReplyFromPromptText/, /canonical main drifted during the authorization prompt/, /readAuthorizationRuntime/,
    /local-runtime-lib\.mjs/, /lifecycleCandidateDigest/, /current_user_can_approve === true/, /pending_deployments/, ])
  assertNoneMatch(productionTerminalAuthorizationScript, [/runtime:local:status/, /execFileSync\(['"]open|gh\s+browse/])
  for (const receipt of [
    'overlap-preservation-receipt.json',
    'overlap-disposition-receipt.json',
    'integration-receipt.json',
    'runtime-review-receipt.json',
    'candidate-manifest.json',
    'authorization-interaction-receipt.json',
    'human-authorization-receipt.json',
    'deployment-receipt.json',
    'state-reconciliation-receipt.json',
    'live-verification-receipt-v2.json',
    'publication-receipt-v2.json',
    'collaborative-release-lifecycle-v2.json',
  ]) {
    assert.match(`${productionLifecycleScript}\n${releaseWorkflow}`, new RegExp(receipt.replace('.', '\\.')))
  }
})
test('release evidence and last-known-good rollback identity are bound before production mutation', () => {
  const verifyJob = workflowJob('verify')
  const deployJob = workflowJob('deploy')
  assertInOrder(verifyJob, ['name: Materialize and verify release evidence', 'release:lifecycle:receipts -- create'])
  assertInOrder(deployJob, [ 'name: Capture current production rollback target', 'name: Revalidate last-known-good rollback identity', 'name: Enforce sole deployment ownership', 'name: Publish exact mirror through protected Git PR', 'name: Deploy exact mirror via Wrangler and record Pages attempt', ])
  assertIncludes(verifyJob, [ 'agentic-graph-production-release-evidence/v1', '--release-evidence "$RUNNER_TEMP/release-evidence.json"', '--integrated-at "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"', ])
  assertNoneMatch(verifyJob, [/git show[^\n]*(?:%cI|%ct)/])
  assertIncludes(productionReleaseTransportScript, [ 'deploymentCommitRevision: pages.deploymentCommitRevision', 'sourceRevision: pages.sourceRevision',
    "schema: 'agentic-graph-production-rollback-recapture/v1'", 'assert.deepEqual(rollbackIdentity, releaseEvidence.rollbackIdentity', 'assert.equal(identityDigest, releaseEvidence.rollbackTargetDigest', ])
  assertIncludes(deployJob, [ 'git -C ../huijoohwee ls-remote origin refs/heads/main', 'fromJSON(inputs.release_evidence).rollbackIdentity.pages.sourceRevision', ])
  assertExcludes(workflowStep(deployJob, 'Checkout rollback agentic-graph source'), [ 'rollbackIdentity.pages.deploymentCommitRevision', ])
})
test('production evidence wiring records exact Pages, D1, transport, browser, and cache observations', () => {
  const deployJob = workflowJob('deploy')
  assertIncludes(deployJob, [ ': > "$RUNNER_TEMP/wrangler-pages-deploy.ndjson"', '--deployment-capture "$RUNNER_TEMP/candidate-pages-deployment.json"',
    '--previous-deployment "$RUNNER_TEMP/previous-production-rollback-recapture.json"', '--evidence-output "$RUNNER_TEMP/d1-reconciliation-evidence.json"',
    '.reconciledAt "$RUNNER_TEMP/d1-reconciliation-evidence.json"', '--carrier "$RUNNER_TEMP/production-lifecycle/collaborative-release-lifecycle-v2.json"', ])
  assertIncludes(`${deployJob}\n${productionReleaseTransportScript}`, [ 'previous-pages-observation.json', 'previous-d1-state-evidence.json', 'previous-production-rollback-recapture.json',
    'previous-production-rollback-digest.txt', 'immutable-origin-smoke.log', 'stable-pages-smoke.log', 'public-route-smoke.log', 'production-fidelity-evidence.json', 'production-sw-convergence-evidence.json',
    'production-transport-evidence.json', ])
  assertIncludes(productionReleaseTransportScript, [ '`${prefix}-pages-deployment-api.json`', '`${prefix}-pages-runtime-readiness.json`', ])
  assertInOrder(deployJob, [ 'name: Record exact Pages deployment receipt', 'name: Upload and activate exact-candidate travel mesh versions', 'name: Reconcile canonical docs into D1', 'name: Record direct D1 state reconciliation receipt',
    'name: Verify live runtime', 'name: Verify immutable and public production transports', 'name: Record live verification receipt', 'name: Record publication receipt', 'name: Seal and validate terminal lifecycle carrier', ])
})
test('production rollback is authoritative, pre-publication only, and emits a terminal carrier', () => {
  const deployJob = workflowJob('deploy')
  const rollbackDocsCheckout = YAML.parse(releaseWorkflow).jobs.deploy.steps.find(step => step.id === 'checkout_rollback_docs')
  assert.equal(rollbackDocsCheckout.with['fetch-depth'], 0, 'rollback docs ancestry needs full Git history')
  assertInOrder(deployJob, [ 'name: Deploy exact mirror via Wrangler and record Pages attempt', 'name: Capture authoritative candidate deployment', 'name: Record exact Pages deployment receipt', 'name: Determine pre-publication rollback eligibility',
    'name: Checkout rollback agentic-graph source', 'name: Install rollback dependencies', 'name: Resolve rollback docs dependency', 'name: Checkout rollback Agentic Canvas OS docs',
    'name: Roll back Pages to exact last-known-good deployment', 'name: Restore and reconcile last-known-good D1 state', 'name: Capture authoritative restored Pages deployment',
    'name: Verify restored immutable Pages runtime', 'name: Verify restored stable Pages runtime', 'name: Verify restored public custom-domain runtime', 'name: Record restored production transport evidence',
    'name: Seal and validate rolled-back lifecycle carrier', ])
  assertAllMatch(deployJob, [ /id: deploy_pages\s*\n\s*continue-on-error: true/, /name: Persist raw production release observations\s*\n\s*if: always\(\)/, ])
  const publisher = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'publish-production-mirror.sh'), 'utf8')
  assertIncludes(deployJob, [ 'id: deployment_authority', "steps.deployment_authority.outputs.mutation_proven == 'true'", "steps.publish_mirror.outputs.publication_committed != 'true'",
    "steps.publish_mirror.outputs.publication_attempted != 'true'", "steps.checkout_rollback_source.outcome == 'success'", "steps.install_rollback_dependencies.outcome == 'success'",
    "steps.rollback_docs.outcome == 'success'", "steps.checkout_rollback_docs.outcome == 'success'", "steps.rollback_pages.outcome == 'success'", "steps.rollback_state.outcome == 'success'",
    "steps.restored_pages.outcome == 'success'", "steps.restored_immutable_smoke.outcome == 'success'", "steps.restored_stable_smoke.outcome == 'success'", "steps.restored_public_smoke.outcome == 'success'",
    "steps.restored_transports.outcome == 'success'", '--failure-observation "$RUNNER_TEMP/release-failure-observation.json"',
    '--restored-pages "$RUNNER_TEMP/restored-pages-evidence.json"', '--restored-state "$RUNNER_TEMP/restored-d1-state-evidence.json"', '--restored-transports "$RUNNER_TEMP/restored-transport-evidence.json"',
    '--observed-mirror "$RUNNER_TEMP/observed-mirror-identity.json"', '--completion rolled-back', 'collaborative-release-lifecycle-rollback-v2.json', ])
  assert.match(publisher, /publication_attempted=true/)
  const eligibility = releaseWorkflow.slice(
    releaseWorkflow.indexOf('name: Determine pre-publication rollback eligibility'),
    releaseWorkflow.indexOf('name: Preserve deployed state after publication boundary'),
  )
  assertExcludes(eligibility, ["steps.deploy_pages.outcome == 'success'"])
  assertAllMatch(productionReleaseTransportScript, [ /schema: 'agentic-graph-pages-deployment-capture\/v1', status: 'deployed', adapterId: PAGES_API_ADAPTER/, /schema: 'agentic-graph-production-release-failure-observation\/v1'/,
    /deployment\|state-reconciliation\|live-verification\|publication\|receipt-persistence/, /schema: 'agentic-graph-production-restored-pages-evidence\/v1', status: 'restored', adapterId: PAGES_API_ADAPTER/,
  ])
  assertAllMatch(productionMirrorObserverScript, [
    /schema: 'agentic-graph-production-observed-mirror-identity\/v1'/, ])
})
test('Pages candidate attribution binds exact Git mirror commit, runtime source, and workflow attempt', () => {
  const sourceRevision = 'a'.repeat(40)
  const deploymentCommitRevision = 'b'.repeat(40)
  const deploymentId = 'candidate-deployment'
  const runIdentity = 'github-actions:huijoohwee/agentic-graph:123:2:pages'
  const attempt = {
    schema: 'agentic-graph-pages-deployment-attempt/v2', status: 'attempt-started',
    previousDeploymentId: 'previous-deployment', runIdentity, sourceRevision, deploymentCommitRevision,
    startedAt: '2026-08-13T01:00:00.000Z',
  }
  const identity = {
    deploymentId, deploymentOrigin: 'https://candidate.pages.dev',
    deploymentCommitRevision, sourceRevision,
    deployedAt: '2026-08-13T01:00:01.000Z',
  }
  assert.equal(assertCandidatePagesAttribution({ identity, deploymentRunIdentity: runIdentity, attempt }), identity)
  assert.throws(
    () => assertCandidatePagesAttribution({ identity, deploymentRunIdentity: 'manual same-SHA deploy', attempt }),
    /not owned by this run/,
  )
  assert.throws(
    () => assertCandidatePagesAttribution({
      identity: { ...identity, deploymentCommitRevision: sourceRevision }, deploymentRunIdentity: runIdentity, attempt,
    }),
    /commit revision drifted/,
  )
  assert.throws(
    () => assertCandidatePagesAttribution({
      identity: { ...identity, deployedAt: attempt.startedAt }, deploymentRunIdentity: runIdentity, attempt,
    }),
    /must complete after attempt start/,
  )
  assert.throws(() => assertCandidatePagesAttribution({
    identity: { ...identity, sourceRevision: deploymentCommitRevision }, deploymentRunIdentity: runIdentity, attempt,
  }), /runtime revision drifted/)
})
test('Pages capture failure preserves a typed mutation-possible reconciliation boundary', () => {
  const deployJob = releaseWorkflow.slice(releaseWorkflow.indexOf('\n  deploy:'))
  const deployStep = deployJob.slice(
    deployJob.indexOf('name: Deploy exact mirror via Wrangler and record Pages attempt'),
    deployJob.indexOf('name: Capture authoritative candidate deployment'),
  )
  const attemptIndex = deployStep.indexOf('verify-production-release-transports.mjs attempt')
  assert.ok(attemptIndex >= 0)
  assert.match(deployStep.slice(attemptIndex), /attempted=true mutation_possible=true/)
  assert.match(deployStep, /--deployment-commit "\$PAGES_DEPLOYMENT_COMMIT"/)
  assert.match(deployJob, /--started-at "\$PAGES_ATTEMPT_STARTED_AT"/)
  assert.match(deployJob, /--attempt "\$RUNNER_TEMP\/pages-deployment-attempt\.json"/)
  assert.doesNotMatch(deployJob.slice(
    deployJob.indexOf('name: Capture authoritative candidate deployment'),
    deployJob.indexOf('name: Record exact Pages deployment receipt'),
  ), /--wrangler-output/)
  assert.match(deployJob, /: > "\$RUNNER_TEMP\/wrangler-pages-deploy\.ndjson"/)
  assert.match(deployJob, /wrangler pages deploy/)
  assert.match(deployJob, /--reconciliation-output "\$RUNNER_TEMP\/pages-mutation-reconciliation\.json"/)
  assert.match(deployJob, /steps\.deployment_authority\.outputs\.mutation_proven == 'true'/)
  assert.match(deployJob, /steps\.deploy_pages\.outputs\.mutation_possible == 'true'/)
  assert.match(productionReleaseTransportScript, /agentic-graph-pages-mutation-reconciliation\/v2/)
  assert.match(productionReleaseTransportScript, /status: 'preserve-required'/)
  assert.match(productionReleaseTransportScript, /mutationPossible: true, mutationProven: false/)
})
test('production release keeps automatic Pages deployment disabled for the exact Git owner', () => {
  assert.match(pagesDeploymentScript, /enforce-git-owner/)
  assert.match(pagesDeploymentScript, /method: 'PATCH'/)
  assert.match(pagesDeploymentScript, /repo_name: 'huijoohwee'/)
  assert.match(pagesDeploymentScript, /production_deployments_enabled: false/)
  assert.match(pagesDeploymentScript, /preview_deployment_setting: 'none'/)
  assert.match(pagesDeploymentScript, /protected workflow deploys with Wrangler/)
})
test('verified production mirror deploys by exact Wrangler commit before live smoke', () => {
  const verifyJob = workflowJob('verify')
  const deployJob = workflowJob('deploy')
  assertInOrder(deployJob, [ 'name: Prewarm returning-user service worker profile', 'name: Publish exact mirror through protected Git PR', 'name: Deploy exact mirror via Wrangler and record Pages attempt', 'name: Capture authoritative candidate deployment', 'name: Verify live runtime',
    'name: Verify exact deployment markers and candidate browser fidelity', 'name: Verify returning-user service worker revision convergence',
    'name: Record live verification receipt', 'name: Record publication receipt', 'name: Verify restored immutable Pages runtime', ])
  assertIncludes(deployJob, [
    '.required_status_checks.strict == true',
    "steps.publish_mirror.outputs.publication_committed == 'true'",
    'CLOUDFLARE_PAGES_PROJECT',
    '../agentic-graph/node_modules/.bin/wrangler pages deploy .',
    '--branch main',
    '--commit-hash "$PAGES_DEPLOYMENT_COMMIT"',
    '--commit-message "$PAGES_RUN_IDENTITY"',
  ])
  assertIncludes(workflowStep(deployJob, 'Verify live runtime'), [ 'AGENTIC_OS_AGENT_READY_BASE_URL: ${{ steps.deployment_authority.outputs.deployment_url }}', ])
  assertIncludes(workflowStep(deployJob, 'Verify restored immutable Pages runtime'), [ 'AGENTIC_OS_AGENT_READY_BASE_URL: ${{ steps.restored_pages.outputs.deployment_url }}', ])
  assertIncludes(releaseSmoke, [ "require('./config/surface-registry.json')", 'registry.publicOrigin', 'AGENTIC_OS_AGENT_READY_BASE_URL:-$configured_public_origin', ])
  assertExcludes(releaseSmoke, ['pages.dev'])
  assertIncludes(agentReadySmoke, [ 'const requestOriginUrl = new URL(process.env.AGENTIC_OS_AGENT_READY_BASE_URL || canonicalBaseUrl).origin', "name: 'root-homepage-app-alias'", "name: 'markdown-negotiation'", ])
  assert.equal(
    (agentReadySmoke.match(/fetch\(toRequestUrl\(/g) || []).length,
    3,
    'every agent-ready request must use the selected transport origin',
  )
  const deployStep = workflowStep(deployJob, 'Deploy exact mirror via Wrangler and record Pages attempt')
  assertInOrder(deployStep, ['release:main-authority:check', 'verify-production-release-transports.mjs attempt'])
  assertIncludes(deployStep, ['--deployment-commit "$PAGES_DEPLOYMENT_COMMIT"', '--started-at "$PAGES_ATTEMPT_STARTED_AT"', 'test "$(git -C ../huijoohwee ls-remote origin refs/heads/main | cut -f1)" = "$PAGES_DEPLOYMENT_COMMIT"'])
  assert.match(deployStep, /wrangler pages deploy/)
  const protectedMutationSteps = [
    ['Enforce sole deployment ownership', 'runtime:pages:owner-enforce'],
    ['Deploy exact mirror via Wrangler and record Pages attempt', 'verify-production-release-transports.mjs attempt'],
    ['Reconcile canonical docs into D1', 'storage:d1:seed:docs'],
  ]
  for (const [stepName, mutationCommand] of protectedMutationSteps) {
    const stepSource = workflowStep(deployJob, stepName)
    assertInOrder(stepSource, ['release:main-authority:check', mutationCommand])
    assertIncludes(stepSource, ['release:candidate:authorization -- verify'])
  }
  const ownerEnforcementStep = workflowStep(deployJob, 'Enforce sole deployment ownership')
  assertInOrder(ownerEnforcementStep, [
    'gh api repos/huijoohwee/huijoohwee/branches/main/protection',
    '.required_approving_review_count >= 1',
    '.dismiss_stale_reviews == true',
    '.required_status_checks.strict == true',
    'select(.context == "Runtime Readiness Gate" and .app_id == 15368)',
    '.allow_force_pushes.enabled == false',
    '.allow_deletions.enabled == false',
    'runtime:pages:owner-enforce',
  ])
  const publishStep = workflowStep(deployJob, 'Publish exact mirror through protected Git PR')
  assertIncludes(publishStep, [ 'bash ../agentic-graph/scripts/publish-production-mirror.sh', 'HUIJOOHWEE_PUSH_TOKEN', 'DOCS_REVISION' ])
  const publisherScript = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'publish-production-mirror.sh'), 'utf8')
  assertInOrder(publisherScript, [
    'git push origin',
    'gh pr create',
    'gh pr checks "$url" --repo huijoohwee/huijoohwee --required --watch --interval 5',
    'gh pr view "$url" --repo huijoohwee/huijoohwee --json reviewDecision,headRefOid',
    'if [ "$reviewed_head_sha" != "$mirror_head_sha" ]; then',
    `test "$review_decision" = 'APPROVED'`,
    'gh pr merge "$url" --repo huijoohwee/huijoohwee --squash --delete-branch',
  ])
  assertIncludes(publisherScript, ['release:main-authority:check', 'release:candidate:authorization -- verify'])
  assert.match(publisherScript, /--subject "\$pages_attempt_identity"/)
  assert.match(publisherScript, /--match-head-commit "\$mirror_head_sha"/)
  assert.match(publisherScript, /publication_attempted=true/)
  assert.deepEqual(YAML.parse(releaseWorkflow).jobs.deploy.steps.find(step => step.id === 'fidelity').env, {
    PRODUCTION_ORIGIN: '${{ steps.deployment_authority.outputs.deployment_url }}', PRODUCTION_MARKER_ORIGIN: '${{ steps.deployment_authority.outputs.deployment_url }}', PRODUCTION_IMMUTABLE_MANIFEST_DIGEST: '${{ needs.verify.outputs.manifest_digest }}', PRODUCTION_BROWSER_HEADLESS: 'false' })
  assertIncludes(deployJob, [ 'xvfb-run --auto-servernum npm run --silent production:fidelity:check',
    'timeout --foreground --kill-after=30s 8m xvfb-run --auto-servernum npm run production:sw-upgrade:prewarm',
    'timeout --foreground --kill-after=30s 12m xvfb-run --auto-servernum npm run --silent production:sw-upgrade:verify', 'PRODUCTION_SW_PROFILE_DIR: ${{ runner.temp }}/agentic-graph-production-sw-profile',
    'PRODUCTION_SW_EVIDENCE_PATH: ${{ runner.temp }}/agentic-graph-production-sw-evidence.json', ])
  assert.equal(
    (
      deployJob.match(
        /PRODUCTION_SW_PROFILE_ORIGIN: ['"]?\$\{\{ steps\.previous\.outputs\.production_origin \}\}/g,
      ) || []
    ).length,
    2,
    'prewarm and verify must share the configured stable Pages production origin',
  )
  assertIncludes(productionServiceWorkerUpgradeScript, [ 'chromium.launchPersistentContext(profileDirectory', 'PRODUCTION_SW_PROFILE_ORIGIN is required',
    'const profileOrigin = normalizeOrigin(profileOriginInput)', 'agentic-graph-production-service-worker-transition/v3', 'assert.equal(evidence.profileOrigin, profileOrigin)', "serviceWorkers: 'allow'",
    'navigator.serviceWorker.getRegistrations()', 'registrations.length !== 1', 'canonicalWorkerScope', 'requireRevisionBoundRegistration: true', "registration.updateViaCache === 'none'",
    "registration.activeState === 'activated'", "registration.installingScriptUrl === ''", "registration.waitingScriptUrl === ''", 'activeAttestedRevision', 'evidence.activeAttestedRevision === expectedRevision',
    'evidence.controllerAttestedRevision === expectedRevision', 'evidence.activeChatRuntimeSchema === CHAT_RUNTIME_SCHEMA',
    'evidence.controllerChatRuntimeSchema === CHAT_RUNTIME_SCHEMA', 'evidence.controllerMatchesActive', 'AG_SERVICE_WORKER_SOURCE_REVISION_REQUEST', 'AG_CHAT_STREAM_RUNTIME_ATTEST_REQUEST',
    'verifyPublishedWorkerSources(expectedRevision)', 'public chat runtime must not retain legacy lifecycle listeners',
    'precacheAssetNamespaces', 'precacheAssetNamespaces[0] === expectedRevision', 'cachedAssetNamespaces', 'cachedAssetNamespaces[0] === expectedRevision', 'cachedHtmlPaths', 'evidence.cachedHtmlPaths.length === 0',
    'preservedSiblingHtmlPaths', 'service worker convergence must preserve sibling application HTML caches', 'precacheHtmlPaths', 'evidence.precacheHtmlPaths.length === 0', 'seedReturningUserCacheProof',
    'evidence.seededCachePaths?.htmlPaths', 'initialNavigationResponse.fromServiceWorker()', 'reloadNavigationResponse.fromServiceWorker()', 'const upgradeObservation = observePageFailures(upgradePage)',
    'upgrade-tab JavaScript module requests returned HTML', 'upgrade-tab browser errors', 'service worker convergence must preserve local-first browser storage', 'production HTTP must remain the sole HTML owner', ])
  assertExcludes(productionServiceWorkerUpgradeScript, [ 'agentic-graph-production-service-worker-upgrade/v1', 'agentic-graph-production-service-worker-upgrade/v2',
    'PRODUCTION_PUBLIC_ORIGIN', 'https://airvio.co', '.unregister(', 'caches.delete', ])
  assertIncludes(productionServiceWorkerRegistrationProof, ['canonicalWorkerScriptUrl'])
  assertIncludes(serviceWorkerReleaseTransitionScript, ['same-revision-recovery', 'revision-upgrade'])
  assertIncludes(serviceWorkerUpgradeCacheProofScript, [ 'service-worker-upgrade-stale-runtime-proof.js', 'kgSwUpgradeStaleHtmlProof', "caches.open('kg-static')",
    'singabldr-pwa:static:20260504-2', '/favicon.ico?kgSwUpgradeStaleHtmlProof=', ])
  assertIncludes(productionFidelityScript, [ 'scriptsOutsideExactReleaseNamespace', 'browserAssetScripts.filter', 'agentic-graph/assets/${expectedSourceRevision}',
    'Physics runtime running with', 'Beach Ball', 'AGENTIC_OS_WORKSPACE_SEED_INVENTORY', 'waitForWorkspaceSeedInventory',
    'aside[aria-label="Markdown Explorer"]', 'section[aria-label="Source Files"]', "name: 'Workspace View'", "name: 'Editor Workspace'", "openWorkspaceFolder(sourceFilesContent, 'docs')",
    "openWorkspaceFolder(sourceFilesContent, 'workspace-seeds')", 'Explorer Source Files workspace-seeds inventory mismatch',
    '?kgPath=%2Fagentic-graph%2F&openEditorWorkspace=1&kgReleaseProof=${expectedSourceRevision}',
    'page.frames().filter', "url.searchParams.get('kgPreview') === '1'", 'evidenceByTarget.reduce', 'browserHeadless', 'heavyRuntimeIntents', 'bodyTextTail', "page.locator('body')", 'Validation seed fallback',
    '__kgHomeSourceAuthorityEvidence', 'prematureSceneMounts', 'waitForHomeSourceAuthority', 'documentLoadedRootCount',
    'data-kg-xr-document-loaded', 'data-kg-xr-scene-media-drop', 'data-kg-xr-empty-world', '--use-gl=angle',
    '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader', 'Home must retain exactly one canonical XR Canvas',
    'Home must not activate Game Mode before explicit invocation', 'LIVE_CANVAS_HERO_SOURCE_SESSION_KEY', 'conflictingShareToken', 'persisted source conflict must be removed at the Home source owner',
    'stale Home source recovery constructed a fallback XR owner', ])
  assertExcludes(productionFidelityScript, [ "getByRole('region', { name: 'Source Files'", "contentFrame().locator('body')", 'PRODUCTION_PUBLIC_ORIGIN', 'publicOrigin', ])
  assertExcludes(verifyJob, ['HUIJOOHWEE_PUSH_TOKEN'])
  assert.match(publisherScript, /gh pr merge "\$url" --repo huijoohwee\/huijoohwee --squash --delete-branch\s+--match-head-commit "\$mirror_head_sha"/)
  assertIncludes(publisherScript, [ 'gh pr create --repo huijoohwee/huijoohwee', 'body_file="$RUNNER_TEMP/production-mirror-pr-body.md"',
    "printf '%s\\n'", 'gh pr create --repo huijoohwee/huijoohwee --base main --head "$branch" --title "$title" --body-file "$body_file"',
    'gh pr checks "$url" --repo huijoohwee/huijoohwee --required --watch --interval 5', '--match-head-commit "$mirror_head_sha"', 'git checkout --detach "$publication_revision"', 'HUIJOOHWEE_PUSH_TOKEN', ])
})
test('service worker release transition distinguishes upgrade from recovery', () => {
  const previousRevision = '1'.repeat(40)
  const expectedRevision = '2'.repeat(40)
  assert.equal(classifyServiceWorkerReleaseTransition({ previousRevision, expectedRevision }), 'revision-upgrade')
  assert.equal(classifyServiceWorkerReleaseTransition({
    previousRevision: expectedRevision,
    expectedRevision,
  }), 'same-revision-recovery')
  assert.throws(
    () => classifyServiceWorkerReleaseTransition({ previousRevision: 'main', expectedRevision }),
    /previous revision must be an exact source revision/,
  )
})
test('returning-user cache proof forwards the requested stale revision', async () => {
  const staleRevision = '3'.repeat(40)
  const page = {
    evaluate: async (_callback, payload) => payload,
  }
  assert.deepEqual(await seedReturningUserCacheProof(page, staleRevision), {
    revision: staleRevision,
    scope: 'agentic-graph',
  })
  assert.deepEqual(await seedReturningUserCacheProof(page), {
    revision: '',
    scope: 'agentic-graph',
  })
})
test('the mirror pull request is opened by the bot and still needs a human approval', () => {
  const deployJob = releaseWorkflow.slice(releaseWorkflow.indexOf('\n  deploy:'))
  const mintStep = workflowStep(deployJob, 'Mint mirror pull request author token')
  assert.match(mintStep, /uses: actions\/create-github-app-token@[0-9a-f]{40}/)
  assertIncludes(mintStep, ['secrets.AOS_FLEET_PIN_APP_PRIVATE_KEY', 'repositories: huijoohwee,', 'permission-contents: read', 'permission-pull-requests: write'])
  assert.equal(releaseWorkflow.split('AOS_FLEET_PIN_APP_PRIVATE_KEY').length, 2, 'only the protected mint step may read the key')
  assertInOrder(deployJob, ['name: Prewarm returning GameXR browser', 'name: Mint mirror pull request author token', 'name: Publish exact mirror through protected Git PR'])
  const publisher = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'publish-production-mirror.sh'), 'utf8')
  assert.equal(publisher.split('GH_TOKEN="$MIRROR_PR_AUTHOR_TOKEN"').length, 2, 'the bot token only opens the pull request')
  assertInOrder(publisher, ['GH_TOKEN="$MIRROR_PR_AUTHOR_TOKEN" gh pr create', '= "app/$MIRROR_PR_AUTHOR"', `test "$review_decision" = 'APPROVED'`, 'gh pr merge "$url"'])
  assertExcludes(publisher, ['gh pr review', '/reviews', '--admin'])
})
test('mirror publication waits for its required check to appear before merge', () => {
  const deployJob = releaseWorkflow.slice(releaseWorkflow.indexOf('\n  deploy:'))
  const publishStep = fs.readFileSync(path.resolve(repoRoot, 'scripts', 'publish-production-mirror.sh'), 'utf8')
  const checkNameIndex = publishStep.indexOf('mirror_check_name="Runtime Readiness Gate"')
  const checkDiscoveryIndex = publishStep.indexOf('for attempt in $(seq 1 60); do')
  const checkWatchIndex = publishStep.indexOf('gh pr checks "$url" --repo huijoohwee/huijoohwee --required --watch --interval 5')
  const baseCheckIndex = publishStep.indexOf('mirror_pr_state="$(gh pr view "$url" --repo huijoohwee/huijoohwee --json baseRefName,baseRefOid,headRefOid,state')
  const mergeIndex = publishStep.indexOf('gh pr merge "$url" --repo huijoohwee/huijoohwee --squash --delete-branch')
  const mergedPrCheckIndex = publishStep.indexOf('merged_pr_state="$(gh pr view "$url" --repo huijoohwee/huijoohwee --json baseRefName,headRefOid,mergeCommit,state')
  assert.ok(checkNameIndex >= 0)
  assert.ok(checkDiscoveryIndex > checkNameIndex)
  assert.match(publishStep, /select\(\.name == "Runtime Readiness Gate"\)/)
  assert.match(publishStep, /Mirror PR did not report required check: \$mirror_check_name/)
  assert.doesNotMatch(publishStep, /Mirror PR has no reported checks; continuing/)
  assert.match(publishStep, /gh pr checks "\$url" --repo huijoohwee\/huijoohwee --required --watch --interval 5/)
  assert.ok(checkWatchIndex > checkDiscoveryIndex)
  assert.ok(baseCheckIndex > checkWatchIndex)
  assert.ok(mergeIndex > baseCheckIndex)
  assertIncludes(publishStep, [
    "if [ \"$mirror_base_ref\" != 'main' ]",
    'if [ "$mirror_verified_head_sha" != "$mirror_head_sha" ]',
    'if [ -z "$main_head_before_merge" ] || [ "$mirror_base_sha" != "$main_head_before_merge" ]',
    "if [ \"$mirror_pr_state_value\" != 'OPEN' ]",
    "if [ \"$merged_pr_state_value\" != 'MERGED' ] || [ \"$merged_base_ref\" != 'main' ] || [ \"$merged_head_sha\" != \"$mirror_head_sha\" ]",
    'git merge-base --is-ancestor "$mirror_merge_commit_sha" origin/main',
    'publication_revision="$mirror_merge_commit_sha"',
    'Protected main advanced beyond the exact reviewed mirror PR merge commit.',
    'git checkout --detach "$publication_revision"',
    'test "$(git rev-parse HEAD)" = "$publication_revision"',
  ])
  assertInOrder(publishStep, ['gh pr merge "$url" --repo huijoohwee/huijoohwee --squash --delete-branch', 'merged_pr_state="$(gh pr view "$url" --repo huijoohwee/huijoohwee --json baseRefName,headRefOid,mergeCommit,state', 'git fetch origin main', 'git merge-base --is-ancestor "$mirror_merge_commit_sha" origin/main', 'publication_revision="$mirror_merge_commit_sha"', 'Protected main advanced beyond the exact reviewed mirror PR merge commit.', 'git checkout --detach "$publication_revision"', 'test "$(git rev-parse HEAD)" = "$publication_revision"', "echo 'publication_committed=true'"])
  assert.match(deployJob, /git -C \.\.\/huijoohwee ls-remote origin refs\/heads\/main \| cut -f1\)" = "\$PAGES_DEPLOYMENT_COMMIT"/)
})
test('rollback is bound to immutable deployment identities', () => {
  assert.match(pagesDeploymentScript, /deployment_trigger\?\.metadata\?\.commit_hash/)
  assert.match(pagesDeploymentScript, /capture-candidate/)
  assert.match(pagesDeploymentScript, /deployment_url/)
  assert.match(pagesDeploymentScript, /writeOutput\('production_origin', productionPagesOrigin, env\)/)
  assert.match(pagesDeploymentScript, /CLOUDFLARE_PAGES_PROJECT must be one lowercase DNS label/)
  assert.match(pagesDeploymentScript, /const pagesHostname = `\$\{projectName\}\.pages\.dev`/)
  assert.match(pagesDeploymentScript, /pages\.dev/)
  assert.match(pagesDeploymentScript, /\/rollback`/)
  assert.doesNotMatch(pagesDeploymentScript, /console\.log\([^\n]*(?:apiToken|CLOUDFLARE_API_TOKEN)/)
})
test('production artifact includes the public app-shell mirror fetched by Pages Functions', () => {
  const artifactStep = releaseWorkflow.slice(
    releaseWorkflow.indexOf('name: Upload verified release artifact'),
    releaseWorkflow.indexOf('\n  deploy:'),
  )
  assert.match(releaseWorkflow, /name: Stage complete verified release artifact/)
  assert.match(releaseWorkflow, /production-mirror-artifact-entries\.mjs stage/)
  assert.match(artifactStep, /path: '\$\{\{ runner.temp \}\}\/verified-production-artifact'/)
  assert.match(artifactStep, /include-hidden-files: true/)
})
test('deploy reconciles verified additions and deletions into the exact mirror base', () => {
  const deployJob = releaseWorkflow.slice(releaseWorkflow.indexOf('\n  deploy:'))
  const downloadIndex = deployJob.indexOf('name: Download verified artifacts')
  const reconcileIndex = deployJob.indexOf('name: Reconcile verified artifact into exact mirror base')
  const deployIndex = deployJob.indexOf('name: Deploy exact mirror via Wrangler and record Pages attempt')
  assert.match(releaseWorkflow, /mirror_revision: ['"]?\$\{\{ steps\.mirror_revision\.outputs\.revision \}\}/)
  assert.match(deployJob, /ref: ['"]?\$\{\{ needs\.verify\.outputs\.mirror_revision \}\}/)
  assert.match(deployJob, /path: ['"]?\$\{\{ runner\.temp \}\}\/production-mirror-artifact/)
  assert.match(deployJob, /production:mirror-artifact:reconcile/)
  assert.ok(downloadIndex >= 0)
  assert.ok(reconcileIndex > downloadIndex)
  assert.ok(deployIndex > reconcileIndex)
  assert.match(productionMirrorArtifactScript, /deletedPaths/)
  assert.match(productionMirrorArtifactScript, /assertManagedDeletedPaths/)
  assert.match(productionMirrorArtifactScript, /assertTrackedDeletedPaths/)
  assert.match(productionMirrorArtifactScript, /--no-renames/)
  assert.match(productionMirrorArtifactScript, /readiness markers must be byte-identical/)
})
test('production release reconciles the exact canonical docs revision before live smoke', () => {
  const deployJob = releaseWorkflow.slice(releaseWorkflow.indexOf('\n  deploy:'))
  const checkoutIndex = deployJob.indexOf('Checkout exact Agentic Canvas OS docs SSOT')
  const seedIndex = deployJob.indexOf('Reconcile canonical docs into D1')
  const smokeIndex = deployJob.indexOf('Verify live runtime')
  assert.match(deployJob, /AGENTIC_OS_AGENTIC_CANVAS_OS_DOCS_ROOT: ['"]?\$\{\{ github\.workspace \}\}\/agentic-os\/catalog\/dictionaries/)
  assert.match(releaseWorkflow, /docs_repository: ['"]?\$\{\{ steps\.agentic_canvas_os_docs\.outputs\.repository \}\}/)
  assert.match(deployJob, /repository: ['"]?\$\{\{ needs\.verify\.outputs\.docs_repository \}\}/)
  assert.match(deployJob, /ref: ['"]?\$\{\{ needs\.verify\.outputs\.docs_revision \}\}/)
  assert.match(
    deployJob,
    /name: Reconcile canonical docs into D1[\s\S]*npm run storage:d1:seed:docs/,
  )
  assert.ok(checkoutIndex >= 0, 'expected the deploy job to checkout the pinned canonical docs revision')
  assert.ok(seedIndex > checkoutIndex, 'expected D1 reconciliation after the pinned docs checkout')
  assert.ok(smokeIndex > seedIndex, 'expected live smoke after D1 reconciliation')
})
test('agent-ready smoke probes the current canonical docs corpus', () => {
  assert.match(agentReadySmoke, /'agentic-canvas-os',\s+'docs',\s+'AGENTS\.md'/m)
  assert.match(agentReadySmoke, /const contentAwareSearchQuery = 'revision-fence'/)
  assert.match(agentReadySmoke, /String\(entry\?\.canonicalPath \|\| ''\) === 'agentic-canvas-os\/docs\/AGENT-DEFINITIONS\.md'/)
  assert.doesNotMatch(agentReadySmoke, /agentic-graph-modularity-prd-tad\.md/)
  assert.doesNotMatch(agentReadySmoke, /agentic-graph-strybldr-starter-template/)
})
test('canonical docs reconciliation uses the lockfile Wrangler version', () => {
  assert.match(docsSeedScript, /'--no-install',\s+'wrangler',\s+'d1'/m)
  assert.doesNotMatch(docsSeedScript, /wrangler@latest/)
})
test('canonical docs reconciliation proves stored content and exact chunk parity', () => {
  const directSeedIndex = docsSeedScript.indexOf('if (shouldUseDirectD1ControlPlane)')
  const publicExportIndex = docsSeedScript.indexOf("console.log('[agentic-graph] export start: before-seed')")
  const directSeedFunction = docsSeedScript.slice(
    docsSeedScript.indexOf('const seedDocumentsDirectlyToD1'),
    docsSeedScript.indexOf('const run = async'),
  )
  assert.match(docsSeedScript, /expectedDocumentSeeds: documentSeeds/)
  assert.match(docsSeedScript, /exportedDocumentChunks: exported\.documentChunks/)
  assert.match(docsSeedScript, /exportWorkspaceDirectlyFromD1/)
  assert.match(docsSeedScript, /graph-snapshots-readback/)
  assert.match(docsSeedScript, /assertNoD1GraphSnapshots\(exported\.graphSnapshots\)/)
  assert.match(docsSeedScript, /buildDirectD1ReconciliationStatements/)
  assert.match(docsSeedScript, /'--command',[\s\S]*'--json'/)
  assert.match(docsSeedScript, /maxBuffer: 64 \* 1024 \* 1024/)
  assert.match(docsSeedScript, /const shouldUseDirectD1ControlPlane = local \|\| isCanonicalProductionOrigin/)
  assert.match(docsSeedScript, /WHERE workspace_id = .*\n.*AND deleted = 0/)
  assert.match(docsSeedScript, /content-parity=passed/)
  assert.match(docsSeedScript, /snapshots=\$\{snapshotParity\.graphSnapshotCount\}/)
  assert.doesNotMatch(docsSeedScript, /joohwee\.pages\.dev/)
  assert.match(docsSeedLibrary, /documents\.revision >= excluded\.revision/)
  assert.match(docsSeedLibrary, /authoritativeUpdatedAtMs/)
  assert.match(docsSeedLibrary, /DELETE FROM graph_snapshots/)
  assert.match(docsSeedLibrary, /canonical_path NOT IN/)
  assert.match(docsSeedLibrary, /document_id NOT IN/)
  assert.equal(
    (directSeedFunction.match(/executeD1SqlFile\(/g) || []).length,
    1,
    'expected one rollback-safe D1 import for the complete authoritative corpus',
  )
  assert.match(directSeedFunction, /authoritative-corpus-reconciliation/)
  assert.ok(directSeedIndex >= 0, 'expected a direct D1 production branch')
  assert.ok(publicExportIndex > directSeedIndex, 'expected direct production reconciliation before any public storage export')
})

test('every travel bootstrap shell step parses in bash', () => {
  for (const step of YAML.parse(bootstrapWorkflow).jobs.bootstrap.steps.filter(entry => entry.run)) {
    const { status, stderr } = spawnSync('bash', ['-n'], { input: step.run, encoding: 'utf8' })
    assert.equal(status, 0, `${step.name}: ${stderr}`)
  }
})
