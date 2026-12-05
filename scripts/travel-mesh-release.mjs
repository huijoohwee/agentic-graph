import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import {
  DIGEST, SENTINEL, SHA, digest,
  releaseConfigFile, removeEphemeralFile, repoRoot, requireText, seal,
} from './travel-mesh-release-plan.mjs'
import {
  assertWorkerSubdomainDisabled, isCloudflareAccessFailure, parseR2BucketNames,
  validateRouteInventory,
} from './travel-mesh-release-inventory.mjs'
import {
  assertProviderSecretInventory, assertReleaseConfigPreservesBaseline, bindingInventory, secretBindingNames, verifyCandidateVersion,
} from './travel-mesh-release-bindings.mjs'
import { probeMesh } from './travel-mesh-release-probes.mjs'
import { CORE_RUNTIME_PROFILE, PAGES_RUNTIME_PROFILE, TRAVEL_RUNTIME_PROFILE, readRuntimeProfile } from './runtime-release-profile.mjs'
import { inspectMigrations, applyMigrations } from './runtime-release-migrations.mjs'

export { parseR2BucketNames, validateRouteInventory }
export { verifyCandidateVersion } from './travel-mesh-release-bindings.mjs'
export { commerceProviderRuntimeProofFor, probeMesh, readBoundedProbeBody,
  verifyCommerceProviderRuntimeProof } from './travel-mesh-release-probes.mjs'

const ABSENT_WORKER = /(?:\b10007\b|worker[^\n]*(?:not found|does not exist)|script[^\n]*(?:not found|does not exist))/i
const SHARED_BASELINE_SECRET_WORKERS = new Set(['mcp', 'storage'])
const candidateTag = sourceSha => `agentic-graph-${sourceSha}`
const candidateMessage = (sourceSha, candidateDigest) => `agentic-graph candidate ${sourceSha} ${candidateDigest}`
const configFlags = (entry, config = entry.config) => ['--config', config, '--env', entry.environment ?? '']
const workerCommand = (entry, command, config = entry.config) => [
  '--no-install', 'wrangler', ...command, ...configFlags(entry, config), '--name', entry.worker,
]

export const execute = (args, { cwd = repoRoot, env = process.env } = {}) => new Promise((resolve, reject) => {
  const child = spawn('npx', args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = '', stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  child.on('error', reject)
  child.on('close', code => code === 0 ? resolve({ stdout, stderr })
    : reject(new Error(`Wrangler command failed (${args.slice(1, 4).join(' ')}): ${stderr.trim() || `exit ${code}`}`)))
})

const runJson = async (run, args, label, options) => {
  const result = await run(args, options)
  try { return JSON.parse(result.stdout) } catch { throw new Error(`${label} did not return JSON`) }
}

export const activeDeployment = (value, worker) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.versions)) throw new Error(`${worker} deployment status is malformed`)
  if (value.versions.length !== 1 || value.versions[0]?.percentage !== 100 || typeof value.versions[0]?.version_id !== 'string') {
    throw new Error(`${worker} must have exactly one active version at 100% before release`)
  }
  return Object.freeze({ deploymentId: requireText(value.id, `${worker} deployment id`), versionId: value.versions[0].version_id,
    createdOn: requireText(value.created_on, `${worker} deployment time`) })
}

const statusFor = async (run, entry) => activeDeployment(await runJson(run,
  workerCommand(entry, ['deployments', 'status']).concat('--json'), `${entry.id} deployment status`), entry.worker)
const snapshotFor = async (run, entry) => {
  try { return await statusFor(run, entry) } catch (error) {
    if (ABSENT_WORKER.test(error.message)) return null
    throw error
  }
}
const versionsFor = async (run, entry) => {
  const value = await runJson(run, workerCommand(entry, ['versions', 'list']).concat('--json'), `${entry.id} version list`)
  if (!Array.isArray(value)) throw new Error(`${entry.id} version list is malformed`)
  return value
}
const viewVersion = (run, entry, versionId) => runJson(run,
  workerCommand(entry, ['versions', 'view', versionId]).concat('--json'), `${entry.id} version`)
const listSecrets = async (run, entry) => {
  const value = await runJson(run, workerCommand(entry, ['secret', 'list']).concat('--format', 'json'), `${entry.id} secret list`)
  if (!Array.isArray(value)) throw new Error(`${entry.id} secret list is malformed`)
  return value.map(item => requireText(item?.name, `${entry.id} secret name`)).sort()
}

export const uploadArguments = (entry, sourceSha, candidateDigest, configuration, config, secretsFile) => [
  '--no-install', 'wrangler', 'versions', 'upload', ...configFlags(entry, config), '--name', entry.worker,
  '--strict', '--keep-vars',
  '--tag', candidateTag(sourceSha), '--message', candidateMessage(sourceSha, candidateDigest),
  ...Object.entries(configuration.overrides[entry.id]).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
  ...(secretsFile ? ['--secrets-file', secretsFile] : []),
]
export const activationArguments = (entry, versionId, message) => workerCommand(entry,
  ['versions', 'deploy', `${versionId}@100`]).concat('--message', message, '--yes')

// Exact GITHUB_WORKFLOW_REF verification supersedes mutable environment.GITHUB_WORKFLOW !== 'Production Release' checks.
export const assertReleaseAuthority = ({ sourceSha, candidateDigest, authorization, environment = process.env }) => {
  if (!SHA.test(sourceSha) || !DIGEST.test(candidateDigest)) throw new Error('release source or candidate digest is malformed')
  if (environment.GITHUB_ACTIONS !== 'true' || environment.GITHUB_REF !== 'refs/heads/main'
    || environment.GITHUB_SHA !== sourceSha
    || !String(environment.GITHUB_WORKFLOW_REF ?? '').includes('/.github/workflows/release.yml@refs/heads/main')) {
    throw new Error('travel mesh mutation is restricted to the protected Production Release workflow on exact main')
  }
  if (authorization?.schema !== 'agentic-human-authorization-receipt/v2' || authorization.status !== 'consumed'
    || authorization.candidateDigest !== candidateDigest || !String(authorization.controllerId ?? '').trim()) {
    throw new Error('travel mesh mutation requires the consumed exact-candidate human authorization receipt')
  }
}

const verifyReceipt = (receipt, schema) => {
  if (receipt?.schema !== schema || !DIGEST.test(receipt.receiptDigest ?? '')) throw new Error(`invalid ${schema} receipt`)
  const { receiptDigest, ...body } = receipt
  if (digest(body) !== receiptDigest) throw new Error(`${schema} receipt digest mismatch`)
  return receipt
}

const secretFile = (entry, secrets, environment) => {
  if (!Object.keys(secrets).length) return null
  const file = path.join(path.resolve(environment.RUNNER_TEMP || os.tmpdir()),
    `agentic-graph-travel-secrets-${entry.id}-${crypto.randomUUID()}.json`)
  fs.writeFileSync(file, JSON.stringify(secrets), { flag: 'wx', mode: 0o600 })
  return file
}
const removeSecretFile = file => { if (file) fs.unlinkSync(file) }

const dryRunUnit = async ({ entry, configuration, environment, run, sourceSha, candidateDigest, baselineVersion }) => {
  const config = releaseConfigFile(entry, configuration)
  const secrets = secretFile(entry, configuration.secrets[entry.id], environment)
  const outdir = path.join(path.resolve(environment.RUNNER_TEMP || os.tmpdir()), `travel-mesh-dry-run-${entry.id}-${crypto.randomUUID()}`)
  try {
    assertReleaseConfigPreservesBaseline(config, baselineVersion, entry, configuration)
    await run(uploadArguments(entry, sourceSha, candidateDigest, configuration, config, secrets).concat('--dry-run', '--outdir', outdir))
  } finally {
    fs.rmSync(outdir, { recursive: true, force: true })
    removeSecretFile(secrets)
    removeEphemeralFile(config)
  }
}

const remoteReadiness = async (run, environment, apiFetch, profile) => {
  const snapshots = new Map(), failures = [], evidence = {}
  for (const entry of profile.plan) {
    try {
      const snapshot = await snapshotFor(run, entry)
      if (!snapshot) failures.push(`${entry.id}: Worker ${entry.worker} is absent; separate bootstrap is required`)
      else snapshots.set(entry.id, snapshot)
    } catch (error) {
      failures.push(`${entry.id}: ${error.message}`)
      if (isCloudflareAccessFailure(error)) return { snapshots, evidence, failures, accessDenied: true }
    }
  }

  const resources = await profile.resources({ run, runJson, environment, apiFetch })
  failures.push(...resources.failures)
  Object.assign(evidence, resources.evidence)
  return { snapshots, evidence, failures }
}

export const preflightMesh = async ({ sourceSha, candidateDigest, authorization,
  environment = process.env, run = execute, apiFetch = fetch, fetchFn = fetch, now = () => new Date(), profile = TRAVEL_RUNTIME_PROFILE }) => {
  assertReleaseAuthority({ sourceSha, candidateDigest, authorization, environment })
  if (profile.id === PAGES_RUNTIME_PROFILE.id) return seal({
    schema: profile.schema('preflight'), status: 'passed', sourceRevision: sourceSha, candidateDigest,
    configurationDigest: digest({ profile: profile.id, workerActivation: 'disabled' }), capturedAt: now().toISOString(),
    resources: { workerActivation: 'disabled' }, units: [],
  })
  const configuration = profile.configure(environment, { sourceSha, candidateDigest })
  profile.validateAuthority?.(authorization, configuration, now)
  const remote = await remoteReadiness(run, environment, apiFetch, profile)
  let migrations
  if (!remote.accessDenied) {
    try { migrations = await inspectMigrations({ run, runJson, configuration, profile }) }
    catch (error) { remote.failures.push(`migrations: ${error.message}`) }
  }
  if (remote.failures.length) throw new Error(`protected travel mesh preflight failed\n${remote.failures.join('\n')}`)
  const units = []
  for (const entry of profile.plan) {
    const previous = remote.snapshots.get(entry.id)
    const versions = await versionsFor(run, entry)
    if (!versions.some(version => version.id === previous.versionId)) throw new Error(`${entry.id} active version is outside the deployable version window`)
    if (versions.some(version => version.annotations?.['workers/tag'] === candidateTag(sourceSha)
      || version.annotations?.['workers/message'] === candidateMessage(sourceSha, candidateDigest))) throw new Error(`${entry.id} already has a version for this exact candidate`)
    const previousVersion = await viewVersion(run, entry, previous.versionId)
    if (SENTINEL.test(JSON.stringify(previousVersion))) throw new Error(`${entry.id} active baseline contains a production sentinel`)
    const existingSecrets = await listSecrets(run, entry), baselineSecrets = secretBindingNames(previousVersion, `${entry.id} baseline`)
    assertProviderSecretInventory(existingSecrets, baselineSecrets, entry, configuration)
    const allowed = new Set(entry.secrets.map(([binding]) => binding)), inherited = baselineSecrets.filter(name => !allowed.has(name))
    if (inherited.length && !SHARED_BASELINE_SECRET_WORKERS.has(entry.id)) throw new Error(`${entry.id} has undeclared inherited secrets: ${inherited.join(', ')}`)
    units.push({ id: entry.id, worker: entry.worker, previous,
      previousVersionDigest: digest(previousVersion), baselineBindingInventory: bindingInventory(previousVersion, `${entry.id} baseline`), existingSecrets,
      preservedSecretNameDigest: digest(baselineSecrets), knownVersionIds: versions.map(version => version.id).sort() })
    await dryRunUnit({ entry, configuration, environment, run, sourceSha, candidateDigest, baselineVersion: previousVersion })
  }
  const baselineProbes = profile.probeBaseline ? await profile.probeBaseline(configuration, { fetchFn }) : null
  return seal({ ...(baselineProbes ? { baselineProbes } : {}), schema: profile.schema('preflight'), status: 'passed', sourceRevision: sourceSha,
    candidateDigest, configurationDigest: configuration.configurationDigest, capturedAt: now().toISOString(),
    resources: remote.evidence, migrations, units })
}

const discoverCandidate = async ({ entry, knownVersionIds, run, sourceSha, candidateDigest, configuration, baselineVersion,
  preservedSecretNameDigest }) => {
  const known = new Set(knownVersionIds)
  const matches = (await versionsFor(run, entry)).filter(version => !known.has(version.id)
    && version.annotations?.['workers/tag'] === candidateTag(sourceSha)
    && version.annotations?.['workers/message'] === candidateMessage(sourceSha, candidateDigest))
  if (matches.length !== 1) throw new Error(`${entry.id} did not produce exactly one new candidate version`)
  return { versionId: matches[0].id, versionDigest: verifyCandidateVersion(await viewVersion(run, entry, matches[0].id),
    entry, sourceSha, candidateDigest, configuration, baselineVersion, preservedSecretNameDigest) }
}

const uploadCandidate = async ({ entry, snapshot, sourceSha, candidateDigest, configuration, environment, run, index, baselineVersion }) => {
  const config = releaseConfigFile(entry, configuration)
  const secrets = secretFile(entry, configuration.secrets[entry.id], environment)
  let commandError = null
  try {
    await run(uploadArguments(entry, sourceSha, candidateDigest, configuration, config, secrets), { env: {
      WRANGLER_OUTPUT_FILE_PATH: path.resolve(environment.RUNNER_TEMP || os.tmpdir(), `wrangler-travel-${index}-${entry.id}.ndjson`),
    } })
  } catch (error) { commandError = error } finally {
    removeSecretFile(secrets)
    removeEphemeralFile(config)
  }
  let candidate = null
  try { candidate = await discoverCandidate({ entry, knownVersionIds: snapshot.knownVersionIds, run, sourceSha, candidateDigest, configuration,
    baselineVersion, preservedSecretNameDigest: snapshot.preservedSecretNameDigest }) } catch (error) {
    if (!commandError) {
      error.uploadAttempted = true
      error.observedCandidate = null
      throw error
    }
  }
  if (commandError) {
    commandError.uploadAttempted = true
    commandError.observedCandidate = candidate
    throw commandError
  }
  return candidate
}

const activateCandidate = async ({ entry, unit, sourceSha, run }) => {
  await run(activationArguments(entry, unit.candidate.versionId, `activate agentic-graph candidate ${sourceSha}`))
  unit.deployed = await statusFor(run, entry)
  if (unit.deployed.versionId !== unit.candidate.versionId) throw new Error(`${entry.id} candidate did not receive 100% traffic`)
  unit.activated = true
}

const compensateUnits = async ({ units, run, sourceSha, profile }) => {
  const restored = [], failures = []
  const rank = new Map(profile.plan.map((entry, index) => [entry.id, index]))
  for (const unit of [...units].sort((left, right) => rank.get(right.id) - rank.get(left.id))) {
    const entry = profile.plan.find(candidate => candidate.id === unit.id)
    try {
      if (digest(await viewVersion(run, entry, unit.previous.versionId)) !== unit.previousVersionDigest) {
        throw new Error('captured previous version digest drifted')
      }
      if (digest(await viewVersion(run, entry, unit.candidate.versionId)) !== unit.candidate.versionDigest) {
        throw new Error('captured candidate version digest drifted')
      }
      const current = await statusFor(run, entry)
      if (current.versionId === unit.previous.versionId) {
        restored.push({ id: entry.id, disposition: 'serving-version-unchanged', inactiveCandidateVersionId: unit.candidate.versionId })
        continue
      }
      if (current.versionId !== unit.candidate.versionId) throw new Error('active version drifted; refusing overwrite')
      await run(activationArguments(entry, unit.previous.versionId, `restore pre-candidate version after ${sourceSha}`))
      const after = await statusFor(run, entry)
      if (after.versionId !== unit.previous.versionId) throw new Error('previous version did not restore')
      restored.push({ id: entry.id, disposition: 'version-restored', versionId: after.versionId })
    } catch (error) { failures.push({ id: entry.id, error: error.message.slice(0, 500) }) }
  }
  return { restored, failures }
}

const servingVersions = async ({ units, run, expectedVersionId, boundary, profile }) => {
  const serving = []
  for (const entry of profile.plan) {
    const unit = units.find(candidate => candidate.id === entry.id), current = await statusFor(run, entry)
    if (!unit || current.versionId !== expectedVersionId(unit)) throw new Error(`${entry.id} serving version drifted ${boundary}`)
    serving.push({ id: entry.id, deploymentId: current.deploymentId, versionId: current.versionId, percentage: 100 })
  }
  return serving
}

const proveRestoredMesh = async ({ units, run, configuration, environment, apiFetch, fetchFn, now, boundary, profile, baselineProbes }) => {
  const expectedVersionId = unit => unit.previous.versionId
  const exposureBefore = await profile.exposure(apiFetch, environment)
  const servingBefore = await servingVersions({ units, run, expectedVersionId, boundary: `before ${boundary} live probes`, profile })
  let probes
  try { probes = await (profile.probeRestored ?? profile.probe)(configuration, { environment, fetchFn, now, baselineProbes }) }
  catch (error) { throw new Error(`${boundary} mesh probe failed: ${error.message}`) }
  const serving = await servingVersions({ units, run, expectedVersionId, boundary: `after ${boundary} live probes`, profile })
  const exposure = await profile.exposure(apiFetch, environment)
  return { status: 'proved', exposureBefore, servingBefore, probes, serving, exposure }
}

export const deployMesh = async ({ sourceSha, candidateDigest, authorization, preflight,
  environment = process.env, run = execute, apiFetch = fetch, fetchFn = fetch, now = () => new Date(), profile = TRAVEL_RUNTIME_PROFILE }) => {
  if (profile.id === PAGES_RUNTIME_PROFILE.id) {
    const configurationDigest = digest({ profile: profile.id, workerActivation: 'disabled' })
    try {
      assertReleaseAuthority({ sourceSha, candidateDigest, authorization, environment })
      verifyReceipt(preflight, profile.schema('preflight'))
      const capturedAt = Date.parse(preflight.capturedAt)
      if (preflight.status !== 'passed' || preflight.sourceRevision !== sourceSha || preflight.candidateDigest !== candidateDigest
        || preflight.configurationDigest !== configurationDigest || JSON.stringify(preflight.units) !== '[]'
        || !Number.isFinite(capturedAt) || capturedAt > now().getTime() + 60_000 || now().getTime() - capturedAt > 30 * 60_000) {
        throw new Error('Pages-only runtime preflight drifted or expired')
      }
      return seal({ schema: profile.schema('release-receipt'), status: 'deployed', sourceRevision: sourceSha,
        candidateDigest, configurationDigest, migrations: { pending: [], applied: false, bookmark: null, disposition: 'not-required' },
        units: [], mutationAttempted: false, mutationProven: false, mutationAmbiguous: false,
        deployedAt: now().toISOString() })
    } catch (error) {
      const failure = seal({ schema: profile.schema('failure-receipt'), status: 'not-mutated', sourceRevision: sourceSha,
        candidateDigest, configurationDigest, migrations: { pending: [], applied: false, bookmark: null, disposition: 'not-attempted' },
        units: [], compensation: { restored: [], failures: [] }, restorationProof: { status: 'not-required', servingBefore: [], probes: [], serving: [] },
        mutationAttempted: false, mutationProven: false, mutationAmbiguous: false,
        failedAt: now().toISOString(), error: String(error?.message ?? error).slice(0, 1_000) })
      const wrapped = new Error(`Pages-only runtime release failed (${failure.status}): ${error.message}`)
      wrapped.receipt = failure
      throw wrapped
    }
  }
  let configuration = null
  const baselineVersions = new Map()
  try {
    assertReleaseAuthority({ sourceSha, candidateDigest, authorization, environment })
    verifyReceipt(preflight, profile.schema('preflight'))
    configuration = profile.configure(environment, { sourceSha, candidateDigest })
    profile.validateAuthority?.(authorization, configuration, now)
    const capturedAt = Date.parse(preflight.capturedAt)
    const expectedUnitIds = profile.plan.map(entry => entry.id)
    if (preflight.sourceRevision !== sourceSha || preflight.candidateDigest !== candidateDigest
      || preflight.configurationDigest !== configuration.configurationDigest
      || preflight.status !== 'passed' || JSON.stringify(preflight.units?.map(unit => unit.id)) !== JSON.stringify(expectedUnitIds)
      || !Number.isFinite(capturedAt) || capturedAt > now().getTime() + 60_000
      || now().getTime() - capturedAt > 30 * 60_000) throw new Error('travel mesh preflight drifted or expired')
    const remote = await remoteReadiness(run, environment, apiFetch, profile)
    if (remote.failures.length || digest(remote.evidence) !== digest(preflight.resources)) {
      throw new Error(`travel mesh resources changed after preflight${remote.failures.length ? `\n${remote.failures.join('\n')}` : ''}`)
    }
    const currentMigrations = await inspectMigrations({ run, runJson, configuration, profile })
    if (digest(currentMigrations) !== digest(preflight.migrations)) throw new Error('D1 migration inventory changed after preflight')
    for (const expected of preflight.units) {
      const entry = profile.plan.find(candidate => candidate.id === expected.id)
      const current = remote.snapshots.get(entry.id)
      if (current.deploymentId !== expected.previous.deploymentId || current.versionId !== expected.previous.versionId) throw new Error(`${entry.id} changed after preflight`)
      const currentVersions = (await versionsFor(run, entry)).map(version => version.id).sort()
      const baselineVersion = await viewVersion(run, entry, current.versionId)
      const currentSecrets = await listSecrets(run, entry)
      assertProviderSecretInventory(currentSecrets, secretBindingNames(baselineVersion, `${entry.id} baseline`), entry, configuration)
      if (JSON.stringify(currentVersions) !== JSON.stringify(expected.knownVersionIds)
        || JSON.stringify(currentSecrets) !== JSON.stringify(expected.existingSecrets)
        || digest(secretBindingNames(baselineVersion, `${entry.id} baseline`)) !== expected.preservedSecretNameDigest
        || digest(baselineVersion) !== expected.previousVersionDigest
        || digest(bindingInventory(baselineVersion, `${entry.id} baseline`)) !== digest(expected.baselineBindingInventory)) {
        throw new Error(`${entry.id} version or secret state changed after preflight`)
      }
      baselineVersions.set(entry.id, baselineVersion)
    }
  } catch (error) {
    const failure = seal({ schema: profile.schema('failure-receipt'), status: 'not-mutated',
      sourceRevision: sourceSha, candidateDigest, configurationDigest: configuration?.configurationDigest ?? null,
      migrations: { pending: [], applied: false, bookmark: null, disposition: 'not-attempted' }, units: [],
      compensation: { restored: [], failures: [] }, restorationProof: { status: 'not-required', servingBefore: [], probes: [], serving: [] },
      mutationAttempted: false, mutationProven: false, mutationAmbiguous: false,
      failedAt: now().toISOString(), error: String(error?.message ?? error).slice(0, 1_000) })
    const wrapped = new Error(`travel mesh deployment failed (${failure.status}): ${error.message}`)
    wrapped.receipt = failure
    throw wrapped
  }
  const units = []
  let routing = { status: 'not-attempted' }
  let identityProvisioning = { status: 'not-attempted' }
  let migrations = { pending: [], applied: false, bookmark: null, disposition: 'not-attempted' }
  try {
    const upload = async (entry, index) => {
      const snapshot = preflight.units.find(candidate => candidate.id === entry.id)
      try {
        const candidate = await uploadCandidate({ entry, snapshot, sourceSha, candidateDigest, configuration, environment, run, index,
          baselineVersion: baselineVersions.get(entry.id) })
        units.push({ id: entry.id, worker: entry.worker, previous: snapshot.previous, previousVersionDigest: snapshot.previousVersionDigest,
          candidate, activated: false })
        await assertWorkerSubdomainDisabled(apiFetch, environment, entry.worker)
      } catch (error) {
        if (error.observedCandidate) units.push({ id: entry.id, worker: entry.worker, previous: snapshot.previous, previousVersionDigest: snapshot.previousVersionDigest,
          candidate: error.observedCandidate, activated: false })
        throw error
      }
    }
    const mcpIndex = profile.plan.findIndex(entry => entry.id === 'mcp')
    for (const [index, entry] of profile.plan.entries()) if (index !== mcpIndex) await upload(entry, index)
    migrations = await applyMigrations({ run, runJson, configuration, profile, expected: preflight.migrations })
    if (profile.initialize) {
      identityProvisioning = { status: 'attempted', disposition: 'retained-forward-compatible' }
      identityProvisioning = await profile.initialize({ configuration, environment, apiFetch, now })
    }
    for (const [index, entry] of profile.plan.entries()) {
      if (index === mcpIndex) await upload(entry, index)
      await activateCandidate({ entry, unit: units.find(candidate => candidate.id === entry.id), sourceSha, run })
    }
    if (profile.configureRouting) {
      routing = { status: 'attempted' }
      routing = await profile.configureRouting({ configuration, environment, apiFetch, expectedDigest: preflight.resources.storageDomain })
    }
    const exposureBefore = await profile.exposure(apiFetch, environment)
    const probes = await profile.probe(configuration, {
      environment, fetchFn, now, providerMetadata: { sourceRevision: sourceSha, providerVersionId: candidateDigest },
    })
    const receiptUnits = profile.plan.map(entry => units.find(unit => unit.id === entry.id))
    const serving = await servingVersions({ units: receiptUnits, run,
      expectedVersionId: unit => unit.candidate.versionId, boundary: 'after live probes', profile })
    const exposure = await profile.exposure(apiFetch, environment)
    await profile.verifyRouting?.({ configuration, environment, apiFetch, routing })
    return seal({ ...(preflight.baselineProbes ? { baselineProbes: preflight.baselineProbes } : {}), schema: profile.schema('release-receipt'), status: 'deployed', sourceRevision: sourceSha,
      candidateDigest, configurationDigest: configuration.configurationDigest, migrations, identityProvisioning, routing, units: receiptUnits,
      exposureBefore, probes, serving, exposure, deployedAt: now().toISOString() })
  } catch (error) {
    if (error.migrationReceipt) migrations = error.migrationReceipt
    const compensation = await compensateUnits({ units, run, sourceSha, profile })
    let routingCompensation = { status: 'not-required' }
    try { routingCompensation = await profile.restoreRouting?.({ configuration, environment, apiFetch, routing }) ?? routingCompensation }
    catch (routingError) { routingCompensation = { status: 'failed', error: routingError.message.slice(0, 1000) } }
    let restorationProof = { status: 'not-proven', servingBefore: [], probes: [], serving: [], error: 'compensation-incomplete' }
    if (!compensation.failures.length) {
      try { restorationProof = await proveRestoredMesh({ units: preflight.units, run, configuration, environment, apiFetch, fetchFn, now,
        boundary: 'self-compensated', profile, baselineProbes: preflight.baselineProbes }) }
      catch (proofError) { restorationProof = { ...restorationProof, status: 'failed', error: proofError.message.slice(0, 1_000) } }
    }
    const mutationAmbiguous = (error.uploadAttempted === true && !error.observedCandidate) || error.migrationMutationPossible === true || identityProvisioning.status === 'attempted' || routingCompensation.status === 'failed'
    const mutationAttempted = error.uploadAttempted === true || units.length > 0 || error.migrationMutationPossible === true
    const mutationProven = units.length > 0 || migrations.applied === true
    const failure = seal({ schema: profile.schema('failure-receipt'),
      status: compensation.failures.length || mutationAmbiguous || restorationProof.status !== 'proved' ? 'preserve-required' : 'rolled-back', sourceRevision: sourceSha,
      candidateDigest, migrations, identityProvisioning, routing, routingCompensation, units: profile.plan.flatMap(entry => units.filter(unit => unit.id === entry.id)),
      compensation, restorationProof, mutationAttempted, mutationProven, mutationAmbiguous,
      failedAt: now().toISOString(), error: String(error?.message ?? error).slice(0, 1_000) })
    const wrapped = new Error(`travel mesh deployment failed (${failure.status}): ${error.message}`)
    wrapped.receipt = failure
    throw wrapped
  }
}

export const restoreMesh = async ({ sourceSha, candidateDigest, authorization, receipt,
  environment = process.env, run = execute, apiFetch = fetch, fetchFn = fetch, now = () => new Date(), profile = TRAVEL_RUNTIME_PROFILE }) => {
  if (profile.id === PAGES_RUNTIME_PROFILE.id) throw new Error('Pages-only runtime profile has no Worker state to restore')
  assertReleaseAuthority({ sourceSha, candidateDigest, authorization, environment })
  verifyReceipt(receipt, profile.schema('release-receipt'))
  const configuration = profile.configure(environment, { sourceSha, candidateDigest })
  if (receipt.status !== 'deployed' || receipt.sourceRevision !== sourceSha || receipt.candidateDigest !== candidateDigest
    || receipt.configurationDigest !== configuration.configurationDigest
    || JSON.stringify(receipt.units?.map(unit => unit.id)) !== JSON.stringify(profile.plan.map(entry => entry.id))) throw new Error('travel mesh rollback receipt drifted from the authorized candidate')
  let compensation = { restored: [], failures: [] }
  try {
    compensation = await compensateUnits({ units: receipt.units, run, sourceSha, profile })
    if (compensation.failures.length) throw new Error(`travel mesh rollback requires preservation: ${compensation.failures.map(item => item.id).join(', ')}`)
    const routingCompensation = await profile.restoreRouting?.({ configuration, environment, apiFetch, routing: receipt.routing }) ?? { status: 'not-required' }
    const restorationProof = await proveRestoredMesh({ units: receipt.units, run, configuration, environment, apiFetch, fetchFn, now,
      boundary: 'restored', profile, baselineProbes: receipt.baselineProbes })
    return seal({ schema: profile.schema('rollback-receipt'), status: 'restored', sourceRevision: sourceSha,
      candidateDigest, configurationDigest: configuration.configurationDigest, forwardCompatibleD1Disposition: receipt.migrations.disposition, identityProvisioning: receipt.identityProvisioning,
      compensation, routingCompensation, restorationProof, probes: restorationProof.probes, serving: restorationProof.serving, restoredAt: now().toISOString() })
  } catch (error) {
    const failure = seal({ schema: profile.schema('rollback-failure-receipt'), status: 'preserve-required',
      sourceRevision: sourceSha, candidateDigest, compensation, failedAt: now().toISOString(), error: error.message.slice(0, 1_000) })
    const wrapped = new Error(`travel mesh rollback failed (${failure.status}): ${error.message}`)
    wrapped.receipt = failure
    throw wrapped
  }
}

const readJson = file => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
const writeJson = (file, value) => fs.writeFileSync(path.resolve(file), `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
const output = (values, name, value) => {
  if (values.output) writeJson(values.output, value)
  if (values['github-output']) fs.appendFileSync(requireText(process.env.GITHUB_OUTPUT, 'GITHUB_OUTPUT'), `${name}=${value.receiptDigest}\n`)
}

const mutationIntentOutputs = Object.freeze({ attempted: true, mutation_possible: true, mutation_proven: false,
  restored: false, compensated: false, preserve_required: true, receipt_sealed: false })

export const meshOutcomeOutputs = receipt => {
  if (receipt == null) return { ...mutationIntentOutputs }
  const profile = [TRAVEL_RUNTIME_PROFILE, CORE_RUNTIME_PROFILE, PAGES_RUNTIME_PROFILE].find(candidate =>
    [candidate.schema('release-receipt'), candidate.schema('failure-receipt')].includes(receipt.schema))
  if (!profile) throw new Error('invalid runtime release receipt schema')
  const release = receipt.schema === profile.schema('release-receipt')
  const schema = release ? receipt.schema : profile.schema('failure-receipt')
  verifyReceipt(receipt, schema)
  if (profile.id === PAGES_RUNTIME_PROFILE.id) {
    if ((release && receipt.status !== 'deployed') || (!release && receipt.status !== 'not-mutated')
      || receipt.mutationAttempted !== false || receipt.mutationProven !== false || receipt.mutationAmbiguous !== false
      || receipt.units?.length !== 0 || !['deployed', 'not-mutated'].includes(receipt.status)) {
      throw new Error('Pages-only runtime receipt claims Worker mutation')
    }
    return { attempted: false, mutation_possible: false, mutation_proven: false,
      restored: false, compensated: false, preserve_required: false, receipt_sealed: true }
  }
  return { attempted: release ? true : receipt.mutationAttempted === true,
    mutation_possible: release ? true : receipt.mutationAttempted === true,
    mutation_proven: release ? true : receipt.mutationProven === true,
    restored: receipt.status === 'rolled-back', compensated: receipt.status === 'rolled-back',
    preserve_required: receipt.status === 'preserve-required', receipt_sealed: true }
}

const appendOutcome = receipt => {
  const outcome = meshOutcomeOutputs(receipt)
  fs.appendFileSync(requireText(process.env.GITHUB_OUTPUT, 'GITHUB_OUTPUT'),
    `${Object.entries(outcome).map(([name, value]) => `${name}=${value}`).join('\n')}\n`)
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  const { values } = parseArgs({ args, strict: true, options: {
    'source-sha': { type: 'string' }, 'candidate-digest': { type: 'string' }, authorization: { type: 'string' },
    preflight: { type: 'string' }, receipt: { type: 'string' }, 'probe-spec': { type: 'string' }, output: { type: 'string' },
    'github-output': { type: 'boolean' },
  } })
  const profile = readRuntimeProfile()
  if (command === 'validate') {
    if (values['github-output']) fs.appendFileSync(requireText(process.env.GITHUB_OUTPUT, 'GITHUB_OUTPUT'), `requires_travel_bootstrap=${profile.requiresTravelBootstrap}\nprofile=${profile.id}\n`)
    process.stdout.write(`${JSON.stringify({ schema: profile.schema('plan'), status: 'passed', profile: profile.id,
      requiresTravelBootstrap: profile.requiresTravelBootstrap, units: profile.plan.map(entry => entry.id) })}\n`)
    return
  }
  if (command === 'probe') {
    if (profile.id === PAGES_RUNTIME_PROFILE.id) throw new Error('Pages-only runtime profile disables Worker probes')
    const probes = profile.id === 'travel'
      ? await probeMesh(requireText(values['probe-spec'] ?? process.env.TRAVEL_MESH_PROBE_SPEC_JSON, '--probe-spec'))
      : await profile.probe(profile.configure(process.env))
    output(values, 'travel_mesh_probe_digest', seal({ schema: profile.schema('probe-receipt'), status: 'passed', probes }))
    return
  }
  const sourceSha = requireText(values['source-sha'], '--source-sha')
  const candidateDigest = requireText(values['candidate-digest'], '--candidate-digest')
  const authorization = readJson(requireText(values.authorization, '--authorization'))
  if (command === 'preflight') {
    output(values, 'travel_mesh_preflight_digest', await preflightMesh({ sourceSha, candidateDigest, authorization, profile }))
    return
  }
  if (command === 'deploy') {
    try {
      const receipt = await deployMesh({ sourceSha, candidateDigest, authorization, profile,
        preflight: readJson(requireText(values.preflight, '--preflight')) })
      output(values, 'travel_mesh_receipt_digest', receipt)
      if (values['github-output']) appendOutcome(receipt)
    } catch (error) {
      if (error.receipt) {
        output(values, 'travel_mesh_failure_digest', error.receipt)
        if (values['github-output']) appendOutcome(error.receipt)
      }
      throw error
    }
    return
  }
  if (command === 'rollback') {
    try {
      output(values, 'travel_mesh_rollback_digest', await restoreMesh({ sourceSha, candidateDigest, authorization, profile,
        receipt: readJson(requireText(values.receipt, '--receipt')) }))
    } catch (error) {
      if (error.receipt) output(values, 'travel_mesh_rollback_failure_digest', error.receipt)
      throw error
    }
    return
  }
  throw new Error('usage: travel-mesh-release.mjs <validate|preflight|deploy|probe|rollback>')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(error => { console.error(error.message); process.exitCode = 1 })
