import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { readContract, repoRoot, validatePullRequestMetadata } from './collaboration-contract.mjs'
import { fetchOpenPullRequests } from './github-active-scope-client.mjs'
import {
  readRuntimeReadinessContract,
  resolveRuntimeDocsDependency,
  runtimeReadinessContractPath,
} from './runtime-readiness-contract.mjs'

export const REQUIRED_CHECKS = Object.freeze(['test', 'budgets'])
const integrationWorkflowPath = path.join(repoRoot, '.github/workflows/integration.yml')
const authorityWorkflowPath = path.join(repoRoot, '.github/workflows/adlc-authority.yml')
const authorityEnrollmentPath = path.join(
  repoRoot,
  'docs/documents/agentic-graph-adlc-authority-enrollment-prd-tad-adr-mvp-gtm.md',
)

const run = (command, args) => execFileSync(command, args, {
  cwd: repoRoot,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
}).trim()

export const replaceRuntimeDocsRevision = (source, currentRevision, nextRevision) => {
  const currentLine = `  ref: "${currentRevision}"`
  const nextLine = `  ref: "${nextRevision}"`
  if (!source.includes(currentLine)) throw new Error('runtime docs dependency ref is not uniquely addressable')
  if (source.indexOf(currentLine) !== source.lastIndexOf(currentLine)) {
    throw new Error('runtime docs dependency ref appears more than once')
  }
  return source.replace(currentLine, nextLine)
}

export const replaceIntegrationRuntimeRevision = (source, currentRevision, nextRevision) => {
  const bindings = [
    /^([ \t]*DOC_SYNC_OS_REVISION: )([0-9a-f]{40})(?=\r?$)/gm,
    /^([ \t]*uses: huijoohwee\/agentic-os\/\.github\/actions\/owner-reuse@)([0-9a-f]{40})(?=\r?$)/gm,
    /^([ \t]*uses: huijoohwee\/agentic-os\/\.github\/actions\/fleet-reuse@)([0-9a-f]{40})(?=\r?$)/gm,
  ]
  for (const binding of bindings) {
    const matches = [...source.matchAll(binding)]
    if (matches.length !== 1 || matches[0][2] !== currentRevision) {
      throw new Error('integration runtime pins must each match the current docs revision exactly once')
    }
    source = source.replace(binding, (_, prefix) => prefix + nextRevision)
  }
  return source
}

export const replaceAuthorityWorkflowRuntimeRevision = (source, currentRevision, nextRevision) => {
  const binding = /^([ \t]*ref: )([0-9a-f]{40})(?=\r?$)/gm
  const matches = [...source.matchAll(binding)]
  if (matches.length !== 1 || matches[0][2] !== currentRevision) {
    throw new Error('authority workflow runtime pin must match the current docs revision exactly once')
  }
  return source.replace(binding, (_, prefix) => prefix + nextRevision)
}

export const replaceAuthorityEnrollmentRuntimeRevision = (source, currentRevision, nextRevision) => {
  const currentBinding = `Graph dependency revision \`${currentRevision}\``
  const nextBinding = `Graph dependency revision \`${nextRevision}\``
  if (!source.includes(currentBinding)) {
    throw new Error('authority enrollment runtime pin is not uniquely addressable')
  }
  if (source.indexOf(currentBinding) !== source.lastIndexOf(currentBinding)) {
    throw new Error('authority enrollment runtime pin appears more than once')
  }
  return source.replace(currentBinding, nextBinding)
}

const resolveProtectedMainRevision = repository => {
  const output = run('git', ['ls-remote', `https://github.com/${repository}.git`, 'refs/heads/main'])
  const [revision, ref] = output.split(/\s+/)
  if (!/^[0-9a-f]{40}$/.test(revision) || ref !== 'refs/heads/main') {
    throw new Error(`could not resolve exact ${repository} main revision`)
  }
  return revision
}

const requireSuccessfulChecks = (repository, revision) => {
  const response = JSON.parse(run('gh', [
    'api',
    `repos/${repository}/commits/${revision}/check-runs?per_page=100`,
  ]))
  for (const name of REQUIRED_CHECKS) {
    const matches = response.check_runs.filter(check => check.name === name)
    if (!matches.some(check => check.status === 'completed' && check.conclusion === 'success')) {
      throw new Error(`${repository}@${revision} has no successful ${name} check`)
    }
  }
}

const appendGitHubOutput = async values => {
  const outputPath = String(process.env.GITHUB_OUTPUT || '').trim()
  if (!outputPath) return
  const body = Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join('')
  await fs.appendFile(outputPath, body, 'utf8')
}

const promotionScope = '#runtime.readiness'
const promotionActor = '@agentic-docs-promoter'
const promotionBot = 'agentic-graph-lifecycle[bot]'
const promotionBranch = /^agent\/automation-([0-9a-f]{12})-([0-9a-f]{12})\/runtime-readiness$/
const promotionFiles = new Set([
  'docs/runtime-readiness-contract.md',
  'package.json',
  'package-lock.json',
  '.github/workflows/integration.yml',
  '.github/workflows/adlc-authority.yml',
  'docs/documents/agentic-graph-adlc-authority-enrollment-prd-tad-adr-mvp-gtm.md',
])

export const selectPromotionCandidate = (pullRequests, contract, repository) => {
  const candidates = pullRequests.filter(pull => (
    validatePullRequestMetadata(pull.body, contract, { allowIncomplete: true })?.scope === promotionScope
    || promotionBranch.test(pull.head?.ref)
  ))
  if (candidates.length > 1) {
    throw new Error(`multiple owners for ${promotionScope}: ${candidates.map(pull => `#${pull.number}`).join(', ')}`)
  }
  const [pull] = candidates
  if (!pull) return null
  const metadata = validatePullRequestMetadata(pull.body, contract, { allowIncomplete: true })
  const branch = promotionBranch.exec(pull.head?.ref)
  if (pull.head?.repo?.full_name !== repository || pull.base?.ref !== 'main'
    || metadata?.scope !== promotionScope || metadata.actor !== promotionActor
    || metadata.action !== '/change' || !branch || !metadata.base_sha.startsWith(branch[2])
    || pull.title !== `Promote Agentic Canvas OS ${branch[1]}`) {
    throw new Error(`promotion scope is held by #${pull.number}`)
  }
  return { pull, target: branch[1], base: metadata.base_sha }
}

const gitHubJson = endpoint => JSON.parse(run('gh', ['api', endpoint]))

const reservePromotionScope = async (targetRevision, baseRevision) => {
  const repository = process.env.GITHUB_REPOSITORY
  const token = process.env.GH_TOKEN
  if (repository !== 'huijoohwee/agentic-graph' || !token
    || ![targetRevision, baseRevision].every(sha => /^[0-9a-f]{40}$/.test(sha))) {
    throw new Error('promotion requires the Graph repository, publisher token and exact revisions')
  }

  const contract = await readContract()
  const active = selectPromotionCandidate(await fetchOpenPullRequests(repository, token), contract, repository)
  if (!active) return

  const { pull, target, base } = active
  const endpoint = `repos/${repository}/pulls/${pull.number}`
  const [commit, ...extraCommits] = gitHubJson(`${endpoint}/commits`)
  const files = gitHubJson(`${endpoint}/files`)
  if (!commit || extraCommits.length || commit.sha !== pull.head.sha
    || commit.commit.author.name !== promotionBot
    || commit.commit.author.email !== `${promotionBot}@users.noreply.github.com`
    || commit.commit.message !== pull.title
    || commit.parents?.length !== 1 || commit.parents[0].sha !== base
    || !files.length || files.some(file => !promotionFiles.has(file.filename))) {
    throw new Error(`promotion #${pull.number} contains changes outside the generated candidate`)
  }
  if (targetRevision.startsWith(target) && base === baseRevision) {
    if (commit.commit.tree.sha !== run('git', ['write-tree'])) {
      throw new Error(`promotion #${pull.number} differs from the generated tree`)
    }
    process.stdout.write(pull.head.sha)
    return
  }

  run('git', ['merge-base', '--is-ancestor', base, baseRevision])
  const ownerCheckout = path.join(repoRoot, '..', 'agentic-os')
  const oldRevision = run('git', ['-C', ownerCheckout, 'rev-parse', '--verify', `${target}^{commit}`])
  run('git', ['-C', ownerCheckout, 'merge-base', '--is-ancestor', oldRevision, targetRevision])
  if (gitHubJson(`${endpoint}/reviews`).length) {
    throw new Error(`promotion #${pull.number} has existing reviews`)
  }
  const current = gitHubJson(endpoint)
  if (current.state !== 'open' || current.head.sha !== pull.head.sha || current.body !== pull.body
    || current.comments || current.review_comments) {
    throw new Error(`promotion #${pull.number} changed during the ownership check`)
  }

  run('gh', ['pr', 'close', String(pull.number), '--repo', repository])
  process.stderr.write(`Closed superseded promotion #${pull.number}; preserved its branch.\n`)
}

export const promoteAgenticCanvasOsRevision = async () => {
  const contract = await readRuntimeReadinessContract()
  const dependency = resolveRuntimeDocsDependency(contract)
  const nextRevision = resolveProtectedMainRevision(dependency.repository)
  requireSuccessfulChecks(dependency.repository, nextRevision)
  const workflow = await fs.readFile(integrationWorkflowPath, 'utf8')
  const nextWorkflow = replaceIntegrationRuntimeRevision(workflow, dependency.ref, nextRevision)
  const authorityWorkflow = await fs.readFile(authorityWorkflowPath, 'utf8')
  const nextAuthorityWorkflow = replaceAuthorityWorkflowRuntimeRevision(
    authorityWorkflow,
    dependency.ref,
    nextRevision,
  )
  const authorityEnrollment = await fs.readFile(authorityEnrollmentPath, 'utf8')
  const nextAuthorityEnrollment = replaceAuthorityEnrollmentRuntimeRevision(
    authorityEnrollment,
    dependency.ref,
    nextRevision,
  )
  if (dependency.ref === nextRevision) {
    await appendGitHubOutput({ changed: 'false', revision: nextRevision })
    return { changed: false, revision: nextRevision }
  }
  const source = await fs.readFile(runtimeReadinessContractPath, 'utf8')
  const nextSource = replaceRuntimeDocsRevision(source, dependency.ref, nextRevision)
  if (dependency.repository !== 'huijoohwee/agentic-os') throw new Error('native docs promotion requires the OS source owner')
  run('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact',
    `https://codeload.github.com/${dependency.repository}/tar.gz/${nextRevision}`])
  await fs.writeFile(runtimeReadinessContractPath, nextSource, 'utf8')
  await fs.writeFile(integrationWorkflowPath, nextWorkflow, 'utf8')
  await fs.writeFile(authorityWorkflowPath, nextAuthorityWorkflow, 'utf8')
  await fs.writeFile(authorityEnrollmentPath, nextAuthorityEnrollment, 'utf8')
  await appendGitHubOutput({ changed: 'true', revision: nextRevision })
  return { changed: true, revision: nextRevision }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, targetRevision, baseRevision] = process.argv.slice(2)
  if (mode === '--reserve-promotion') {
    await reservePromotionScope(targetRevision, baseRevision)
  } else if (mode === undefined) {
    const result = await promoteAgenticCanvasOsRevision()
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } else {
    throw new Error(`unknown promotion mode: ${mode}`)
  }
}
