import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sha = /^[0-9a-f]{40}$/u
const archive = 'https://codeload.github.com/huijoohwee/agentic-os/tar.gz/'
const runtimeReadinessContractPath = path.join(repoRoot, 'docs/runtime-readiness-contract.md')
const integrationWorkflowPath = path.join(repoRoot, '.github/workflows/integration.yml')
const authorityWorkflowPath = path.join(repoRoot, '.github/workflows/adlc-authority.yml')
const authorityEnrollmentPath = path.join(
  repoRoot,
  'docs/documents/agentic-graph-adlc-authority-enrollment-prd-tad-adr-mvp-gtm.md',
)
const retiredWorkflowPath = path.join(repoRoot, '.github/workflows/promote-agentic-canvas-os.yml')
const promotionFiles = Object.freeze([
  '.github/workflows/adlc-authority.yml',
  '.github/workflows/integration.yml',
  'docs/documents/agentic-graph-adlc-authority-enrollment-prd-tad-adr-mvp-gtm.md',
  'docs/runtime-readiness-contract.md',
  'package-lock.json',
  'package.json',
].sort())

const run = (command, args, options = {}) => execFileSync(command, args, {
  cwd: repoRoot,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
  timeout: 120_000,
  ...options,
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

export function readRuntimeDocsBinding(source) {
  const lines = source.split(/\r?\n/u)
  const starts = lines.flatMap((line, index) => line === 'docs_dependency:' ? [index] : [])
  if (starts.length !== 1) throw new Error('runtime docs dependency section must appear exactly once')
  const start = starts[0] + 1
  let end = lines.length
  for (let index = start; index < lines.length; index += 1) {
    if (lines[index] && !/^[ \t]/u.test(lines[index])) { end = index; break }
  }
  const block = lines.slice(start, end)
  const repositories = block.filter(line => /^  repository:/u.test(line))
  const revisions = block.flatMap(line => {
    const match = /^  ref: "([0-9a-f]{40})"$/u.exec(line)
    return match ? [match[1]] : /^  ref:/u.test(line) ? ['invalid'] : []
  })
  if (repositories.length !== 1 || repositories[0] !== '  repository: "https://github.com/huijoohwee/agentic-os.git"'
    || revisions.length !== 1 || !sha.test(revisions[0])) {
    throw new Error('runtime docs dependency must bind one exact Agentic OS repository and revision')
  }
  return { repository: 'huijoohwee/agentic-os', revision: revisions[0] }
}

function resolvePackagePin(url) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-os-pin-'))
  try {
    fs.writeFileSync(path.join(staging, 'package.json'), '{"private":true}\n')
    run('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund',
      '--save-dev', '--save-exact', url], { cwd: staging })
    const { packages } = JSON.parse(fs.readFileSync(path.join(staging, 'package-lock.json'), 'utf8'))
    const installed = packages['node_modules/agentic-os']
    if (Object.keys(packages).length !== 2 || packages[''].devDependencies?.['agentic-os'] !== url
      || installed?.resolved !== url || !installed.integrity?.startsWith('sha512-')
      || Object.keys(installed.dependencies ?? {}).length || Object.keys(installed.optionalDependencies ?? {}).length
      || Object.keys(installed.peerDependencies ?? {}).length) {
      throw new Error('Expected one exact Agentic OS package without runtime dependencies')
    }
    return installed
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

export function prepareCentralPromotion(targetRevision) {
  if (!sha.test(targetRevision ?? '')) throw new Error('central pin preparation requires one exact owner revision')
  if (fs.existsSync(retiredWorkflowPath)) throw new Error('Retire the Graph schedule before enrolling Graph in the fleet')
  const status = run('git', ['status', '--porcelain=v1', '--untracked-files=all'])
  if (status) throw new Error('central pin preparation requires a clean Graph main checkout')
  const base = run('git', ['rev-parse', 'HEAD'])
  const ownerRoot = path.resolve(repoRoot, '..', 'owner')
  if (run('git', ['-C', ownerRoot, 'rev-parse', 'HEAD']) !== targetRevision) {
    throw new Error('checked-out Agentic OS source differs from the selected fleet revision')
  }
  const runtimeSource = fs.readFileSync(runtimeReadinessContractPath, 'utf8')
  const currentRevision = readRuntimeDocsBinding(runtimeSource).revision
  run('git', ['-C', ownerRoot, 'merge-base', '--is-ancestor', currentRevision, targetRevision])

  const integrationSource = fs.readFileSync(integrationWorkflowPath, 'utf8')
  const authoritySource = fs.readFileSync(authorityWorkflowPath, 'utf8')
  const enrollmentSource = fs.readFileSync(authorityEnrollmentPath, 'utf8')
  const nextFiles = new Map([
    [runtimeReadinessContractPath, replaceRuntimeDocsRevision(runtimeSource, currentRevision, targetRevision)],
    [integrationWorkflowPath, replaceIntegrationRuntimeRevision(integrationSource, currentRevision, targetRevision)],
    [authorityWorkflowPath, replaceAuthorityWorkflowRuntimeRevision(authoritySource, currentRevision, targetRevision)],
    [authorityEnrollmentPath, replaceAuthorityEnrollmentRuntimeRevision(enrollmentSource, currentRevision, targetRevision)],
  ])
  const manifestPath = path.join(repoRoot, 'package.json')
  const lockPath = path.join(repoRoot, 'package-lock.json')
  const original = new Map([...nextFiles.keys(), manifestPath, lockPath].map(file => [file, fs.readFileSync(file, 'utf8')]))
  const manifest = JSON.parse(original.get(manifestPath))
  const lock = JSON.parse(original.get(lockPath))
  const currentPin = archive + currentRevision
  if (manifest.devDependencies?.['agentic-os'] !== currentPin
    || lock.packages?.['']?.devDependencies?.['agentic-os'] !== currentPin
    || lock.packages?.['node_modules/agentic-os']?.resolved !== currentPin
    || !lock.packages['node_modules/agentic-os'].integrity?.startsWith('sha512-')) {
    throw new Error('Graph package and lock pins must agree with its current runtime revision')
  }
  if (currentRevision === targetRevision) return { changed: false, status: 'current', target: targetRevision, base }

  const targetPin = archive + targetRevision
  lock.packages['node_modules/agentic-os'] = resolvePackagePin(targetPin)
  lock.packages[''].devDependencies['agentic-os'] = targetPin
  manifest.devDependencies['agentic-os'] = targetPin
  nextFiles.set(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  nextFiles.set(lockPath, JSON.stringify(lock, null, 2) + '\n')
  try {
    for (const [file, value] of nextFiles) fs.writeFileSync(file, value, 'utf8')
    return { changed: true, target: targetRevision, base, files: [...promotionFiles] }
  } catch (error) {
    for (const [file, value] of original) fs.writeFileSync(file, value, 'utf8')
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [mode, targetRevision] = process.argv.slice(2)
  if (mode !== '--prepare-central') throw new Error('Expected --prepare-central <exact-owner-revision>')
  process.stdout.write(`${JSON.stringify(prepareCentralPromotion(targetRevision))}\n`)
}
