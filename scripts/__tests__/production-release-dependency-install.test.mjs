import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import YAML from 'yaml'

const installer = path.resolve(import.meta.dirname, '../install-production-release-dependencies.sh')
const sharedInstaller = path.resolve(import.meta.dirname, '../install-agentic-graph-dependencies.sh')
test('verify and deploy install dependencies before consuming the mirror runtime', () => {
  const workflow = YAML.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../.github/workflows/release.yml'), 'utf8'))
  for (const [job, consumer] of [['verify', 'Verify complete mirror runtime seal before activation'],
    ['deploy', 'Reconcile verified artifact into exact mirror base']]) {
    const steps = workflow.jobs[job].steps
    const install = steps.findIndex(step => step.run === 'bash ./scripts/install-production-release-dependencies.sh')
    assert.ok(install >= 0)
    assert.equal(steps[install]['working-directory'], 'agentic-graph')
    assert.ok(steps[install].env.AGENTIC_BASE_READ_KEY.includes('secrets.AGENTIC_BASE_READ_KEY'))
    assert.ok(steps.findIndex(step => step.name === consumer) > install)
  }
  const rollback = workflow.jobs.deploy.steps.find(step => step.name === 'Install rollback dependencies')
  assert.equal(rollback['working-directory'], 'rollback-agentic-graph')
  assert.equal(rollback.run, 'source ./scripts/install-agentic-graph-dependencies.sh')
  assert.ok(rollback.env.AGENTIC_BASE_READ_KEY.includes('secrets.AGENTIC_BASE_READ_KEY'))
})
const runInstaller = (t, { mirrorRoot = '', graphFailures = 0, mirrorFailures = 0, readKey = 'test-read-key', installerPath = installer } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-dependency-install-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const bin = path.join(root, 'bin'), cwd = path.join(root, 'agentic-graph')
  fs.mkdirSync(bin); fs.mkdirSync(cwd)
  const log = path.join(root, 'calls.jsonl')
  fs.writeFileSync(log, '')
  const shim = `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const command = path.basename(process.argv[1]), args = process.argv.slice(2);
const keyDir = fs.readdirSync(process.env.LC_INSTALL_KEY_DIR).find(name => name.startsWith('agentic-base-read.'));
const keyFile = keyDir ? path.join(process.env.LC_INSTALL_KEY_DIR, keyDir, 'id_ed25519') : '';
const keyExists = fs.existsSync(keyFile);
let installFileMode = null;
if (command === 'npm' && args.includes('ci')) {
  const packageFile = path.join(process.env.LC_INSTALL_KEY_DIR, 'package-mode-probe');
  fs.writeFileSync(packageFile, 'probe', { mode: 0o666 });
  installFileMode = fs.statSync(packageFile).mode & 0o777;
}
fs.appendFileSync(process.env.LC_INSTALL_LOG, JSON.stringify({
    command, args,
  rawKeyPresent: Object.hasOwn(process.env, 'AGENTIC_BASE_READ_KEY'),
  sshConfigured: Boolean(process.env.GIT_SSH_COMMAND),
  keyExists,
  keyMode: keyExists ? fs.statSync(keyFile).mode & 0o777 : null,
  installUmask: process.umask(),
  installFileMode,
}) + '\\n');
if (command === 'npm' && args.includes('ci')) {
  const mirror = args.includes('--prefix');
  const counter = process.env.LC_INSTALL_LOG + (mirror ? '.mirror' : '.graph');
  const attempt = Number(fs.existsSync(counter) ? fs.readFileSync(counter, 'utf8') : 0) + 1;
  fs.writeFileSync(counter, String(attempt));
  if (attempt <= Number(process.env[mirror ? 'LC_INSTALL_MIRROR_FAILURES' : 'LC_INSTALL_GRAPH_FAILURES'])) process.exit(17);
}
`
  for (const command of ['npm', 'npx', 'sleep']) fs.writeFileSync(path.join(bin, command), shim, { mode: 0o755 })
  const result = spawnSync('bash', ['-c', 'umask 022; source "$1"', 'bash', installerPath], { cwd, encoding: 'utf8', timeout: 10_000,
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      AGENTIC_OS_PUBLISH_REPOSITORY_ROOT: mirrorRoot, LC_INSTALL_LOG: log,
      AGENTIC_BASE_READ_KEY: readKey, LC_INSTALL_KEY_DIR: root, RUNNER_TEMP: root,
      AGENTIC_GRAPH_NATIVE_REBUILD: 'required',
      LC_INSTALL_GRAPH_FAILURES: String(graphFailures), LC_INSTALL_MIRROR_FAILURES: String(mirrorFailures) } })
  if (result.error) throw result.error
  const observations = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  return { ...result, observations, calls: observations.map(({ command, args }) => [command, ...args]), root }
}

test('release setup installs the mirror lockfile without rebuilding unrelated native dependencies', async t => {
  const result = runInstaller(t)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.observations[0], {
    command: 'npm', args: ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], rawKeyPresent: false,
    sshConfigured: true, keyExists: true, keyMode: 0o600, installUmask: 0o022, installFileMode: 0o644,
  })
  assert.deepEqual(result.calls, [
    ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
    ['npm', '--prefix', '../huijoohwee', 'ci', '--ignore-scripts', '--include=dev'],
    ['npm', 'run', 'smoke:prepare'],
    ['npx', 'playwright', 'install', '--with-deps', 'chromium'],
  ])
  assert.equal(result.calls.some(call => call[0] === 'npm' && call[1] === 'rebuild'), false)
  assert.ok(result.observations.slice(1).every(item => !item.rawKeyPresent && !item.sshConfigured && !item.keyExists))
  assert.deepEqual((await fsp.readdir(result.root)).filter(name => name.startsWith('agentic-base-read.')), [])
})

test('shared setup rebuilds native dependencies unless the caller opts out', t => {
  const result = runInstaller(t, { installerPath: sharedInstaller })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.calls, [
    ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
    ['npm', 'rebuild', '--no-audit', '--no-fund'],
  ])
})

test('release setup preserves the configured mirror path without splitting spaces', t => {
  const result = runInstaller(t, { mirrorRoot: '/fixture/production mirror' })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.calls.filter(call => call.includes('--prefix')),
    [['npm', '--prefix', '/fixture/production mirror', 'ci', '--ignore-scripts', '--include=dev']])
  assert.deepEqual(result.calls.filter(call => call[0] === 'sleep'), [])
  assert.deepEqual(result.calls.at(-1), ['npx', 'playwright', 'install', '--with-deps', 'chromium'])
})

test('first source or mirror install failure stops without rerunning or preparing release', t => {
  for (const failures of [{ graphFailures: 1 }, { mirrorFailures: 1 }]) {
    const result = runInstaller(t, failures)
    assert.equal(result.status, 17)
    assert.equal(result.calls.filter(call => call[0] === 'sleep').length, 0)
    assert.ok(result.calls.every(call => !call.includes('smoke:prepare') && call[0] !== 'npx'))
    const installs = result.calls.filter(call => call.includes('ci'))
    assert.equal(installs.length, failures.graphFailures ? 1 : 2)
    assert.deepEqual(fs.readdirSync(result.root).filter(name => name.startsWith('agentic-base-read.')), [])
  }
})

test('missing private Base key fails before any package install', t => {
  const result = runInstaller(t, { readKey: '' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /AGENTIC_BASE_READ_KEY is required/)
  assert.deepEqual(result.calls, [])
})


test('Integration Gate propagates the first dependency failure without rerunning install', t => {
  const workflow = YAML.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../.github/workflows/integration.yml'), 'utf8'))
  const installs = Object.values(workflow.jobs).flatMap(job => job.steps || []).filter(step => step.name === 'Install dependencies')
  assert.equal(installs.length, 2, 'the gate and the agent mission job')
  assert.deepEqual(installs[1], installs[0], 'both jobs share one install step')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'integration-install-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const log = path.join(root, 'calls')
  fs.writeFileSync(path.join(root, 'npm'), '#!/bin/sh\nprintf "install\\n" >> "$LC_INSTALL_LOG"\nexit 17\n', { mode: 0o755 })
  const result = spawnSync('bash', ['-e', '-c', installs[0].run], { encoding: 'utf8', timeout: 1000,
    env: { ...process.env, PATH: `${root}${path.delimiter}${process.env.PATH}`, LC_INSTALL_LOG: log, RUNNER_TEMP: root } })
  assert.equal(result.status, 17, result.stderr)
  assert.equal(fs.readFileSync(log, 'utf8'), 'install\n')
})
