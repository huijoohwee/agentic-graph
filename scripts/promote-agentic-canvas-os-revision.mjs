import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { repoRoot } from './collaboration-contract.mjs'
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
  const result = await promoteAgenticCanvasOsRevision()
  process.stdout.write(`${JSON.stringify(result)}\n`)
}
