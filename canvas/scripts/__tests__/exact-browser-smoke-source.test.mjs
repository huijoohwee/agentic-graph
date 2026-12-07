import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { captureBrowserWorktreeCandidate, assertBrowserWorktreeCandidateUnchanged, assertMissionBrowserVerifierBaseline } from '../lib/exact-browser-smoke-source.mjs'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const runnerPath = join(repositoryRoot, 'canvas/scripts/run_agent_mission_browser_smoke.mjs')
const changedCandidate = /Browser proof source candidate changed/
const hiddenIndex = /index flags|unresolved entries/

function assertContentChanged(before, after) {
  assert.notEqual(after.sourceDigest, before.sourceDigest)
  assert.equal(after.indexDigest, before.indexDigest)
  assert.equal(after.head, before.head)
  assert.equal(after.headTree, before.headTree)
  assert.equal(after.branch, before.branch)
  assert.throws(() => assertBrowserWorktreeCandidateUnchanged(before), changedCandidate)
}

test('commit-free worktree captures use one disposable shared clone', { concurrency: false }, async t => {
  const temporary = mkdtempSync(join(tmpdir(), 'exact-browser-smoke-source-'))
  t.after(() => rmSync(temporary, { recursive: true, force: true }))
  const root = join(temporary, 'repository')
  execFileSync('git', ['clone', '--shared', '--quiet', '--', repositoryRoot, root], {
    cwd: temporary, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0' },
  })
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const status = () => git('status', '--porcelain=v1', '--untracked-files=all', '-z')
  const capture = () => captureBrowserWorktreeCandidate(root)
  const refsBefore = git('show-ref')
  const fixtureName = 'requirements.txt'
  const fixturePath = join(root, fixtureName)
  const originalBytes = readFileSync(fixturePath)
  const originalMode = statSync(fixturePath).mode & 0o777
  const fixtureEntry = git('ls-files', '--stage', '--', fixtureName).trim()
  const [, fixtureBlob] = fixtureEntry.split(' ')
  const restoreFixture = () => {
    writeFileSync(fixturePath, originalBytes)
    chmodSync(fixturePath, originalMode)
    git('add', '--', fixtureName)
  }
  const editFixture = suffix => writeFileSync(fixturePath, Buffer.concat([originalBytes, Buffer.from(suffix)]))
  assert.ok(originalBytes.length < 4096, 'Use a known small tracked fixture')
  assert.match(fixtureEntry, /^100644 [a-f0-9]{40} 0\trequirements\.txt$/)
  assert.ok(readFileSync(join(root, '.git/objects/info/alternates'), 'utf8').trim(), 'Reuse existing objects through --shared')
  assert.equal(status(), '')
  const clean = capture()

  await t.test('captures are deterministic, frozen, and identify the exact repository', () => {
    assert.deepEqual(capture(), clean)
    assert.equal(Object.isFrozen(clean), true)
    assert.deepEqual(Object.keys(clean).sort(), [
      'schema', 'root', 'head', 'headTree', 'branch', 'sourceDigest', 'indexDigest',
      'dirty', 'trackedPathCount', 'untrackedPathCount',
    ].sort())
    assert.equal(clean.schema, 'agentic-graph/browser-worktree-candidate/v1')
    assert.equal(clean.root, realpathSync(root))
    assert.equal(clean.head, git('rev-parse', 'HEAD').trim())
    assert.equal(clean.headTree, git('rev-parse', 'HEAD^{tree}').trim())
    assert.equal(clean.branch, git('branch', '--show-current').trim())
    assert.match(clean.sourceDigest, /^[a-f0-9]{64}$/)
    assert.match(clean.indexDigest, /^[a-f0-9]{64}$/)
    assert.equal(clean.dirty, false)
    assert.equal(clean.trackedPathCount, git('ls-files', '-z').split('\0').filter(Boolean).length)
    assert.equal(clean.untrackedPathCount, 0)
  })

  await t.test('ordinary reads preserve the candidate and unchanged assertions return a frozen recapture', () => {
    assert.deepEqual(readFileSync(fixturePath), originalBytes)
    const actual = assertBrowserWorktreeCandidateUnchanged(clean)
    assert.deepEqual(actual, clean)
    assert.notEqual(actual, clean)
    assert.equal(Object.isFrozen(actual), true)
  })

  await t.test('tracked byte changes are detected even when porcelain and byte length stay identical', t => {
    t.after(restoreFixture)
    editFixture('\nfirst-value\n')
    const before = capture(), porcelain = status(), size = statSync(fixturePath).size
    assert.equal(before.dirty, true)
    editFixture('\nother-value\n')
    assert.equal(statSync(fixturePath).size, size)
    assert.equal(status(), porcelain)
    const after = capture()
    assertContentChanged(before, after)
    assert.equal(after.trackedPathCount, before.trackedPathCount)
    assert.deepEqual(assertBrowserWorktreeCandidateUnchanged(after), after)
  })

  await t.test('different staged bytes are bound independently of identical unstaged bytes and porcelain', t => {
    t.after(restoreFixture)
    editFixture('\nstaged-one\n')
    git('add', '--', fixtureName)
    editFixture('\nworktree-only\n')
    const worktreeBytes = readFileSync(fixturePath)
    const before = capture(), porcelain = status()
    assert.equal(porcelain, `MM ${fixtureName}\0`)
    editFixture('\nstaged-two\n')
    git('add', '--', fixtureName)
    writeFileSync(fixturePath, worktreeBytes)
    assert.deepEqual(readFileSync(fixturePath), worktreeBytes)
    assert.equal(status(), porcelain)
    const after = capture()
    assert.notEqual(after.indexDigest, before.indexDigest)
    assert.notEqual(after.sourceDigest, before.sourceDigest)
    assert.equal(after.head, before.head)
    assert.equal(after.headTree, before.headTree)
    assert.throws(() => assertBrowserWorktreeCandidateUnchanged(before), changedCandidate)
  })

  for (const name of ['browser candidate with spaces.txt', 'browser candidate\nwith newline.txt']) {
    await t.test(`untracked bytes, additions, and removals are bound: ${JSON.stringify(name)}`, t => {
      const path = join(root, name)
      t.after(() => rmSync(path, { force: true }))
      writeFileSync(path, Buffer.from([0, 1, 2, 3]))
      assert.ok(git('ls-files', '--others', '--exclude-standard', '-z').split('\0').includes(name))
      const added = capture(), porcelain = status()
      assert.equal(added.dirty, true)
      assert.equal(added.untrackedPathCount, clean.untrackedPathCount + 1)
      assert.equal(added.trackedPathCount, clean.trackedPathCount)
      assertContentChanged(clean, added)
      writeFileSync(path, Buffer.from([0, 1, 2, 4]))
      assert.equal(status(), porcelain)
      const changed = capture()
      assertContentChanged(added, changed)
      rmSync(path)
      const removed = capture()
      assertContentChanged(changed, removed)
      assert.deepEqual(removed, clean)
    })
  }

  await t.test('executable mode is bound even for an already modified tracked file', t => {
    t.after(restoreFixture)
    editFixture('\nmode-fixture\n')
    chmodSync(fixturePath, 0o644)
    const before = capture(), bytes = readFileSync(fixturePath), porcelain = status()
    chmodSync(fixturePath, 0o755)
    assert.deepEqual(readFileSync(fixturePath), bytes)
    assert.equal(status(), porcelain)
    assertContentChanged(before, capture())
  })

  await t.test('symlink target strings are bound, not just dereferenced contents', t => {
    const firstTarget = join(root, 'browser-target-a.txt')
    const secondTarget = join(root, 'browser-target-b.txt')
    const link = join(root, 'browser-candidate-link')
    t.after(() => {
      for (const path of [link, firstTarget, secondTarget]) rmSync(path, { force: true })
    })
    writeFileSync(firstTarget, 'identical target contents\n')
    writeFileSync(secondTarget, 'identical target contents\n')
    symlinkSync('browser-target-a.txt', link)
    const before = capture(), porcelain = status()
    rmSync(link)
    symlinkSync('browser-target-b.txt', link)
    assert.equal(status(), porcelain)
    assert.deepEqual(readFileSync(firstTarget), readFileSync(link))
    const changedTarget = capture()
    assertContentChanged(before, changedTarget)
    rmSync(link)
    symlinkSync('./browser-target-b.txt', link)
    assert.equal(realpathSync(link), realpathSync(secondTarget))
    assert.equal(status(), porcelain)
    assertContentChanged(changedTarget, capture())
  })

  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    await t.test(`rejects ${flag} rather than trusting hidden tracked mutations`, t => {
      t.after(() => {
        git('update-index', `--no-${flag}`, '--', fixtureName)
        restoreFixture()
      })
      git('update-index', `--${flag}`, '--', fixtureName)
      editFixture('\nhidden-change\n')
      assert.notEqual(git('ls-files', '-v', '--', fixtureName)[0], 'H')
      assert.throws(capture, hiddenIndex)
      assert.throws(() => assertBrowserWorktreeCandidateUnchanged(clean), hiddenIndex)
    })
  }

  await t.test('rejects unresolved index stages without making a merge or commit', t => {
    t.after(restoreFixture)
    const zero = '0'.repeat(40)
    const entries = [
      `0 ${zero}\t${fixtureName}\n`,
      ...[1, 2, 3].map(stage => `100644 ${fixtureBlob} ${stage}\t${fixtureName}\n`),
    ].join('')
    execFileSync('git', ['-C', root, 'update-index', '--index-info'], { input: entries })
    assert.equal(git('ls-files', '--unmerged', '-z', '--', fixtureName).split('\0').filter(Boolean).length, 3)
    assert.throws(capture, /index flags|unresolved entries|resolved files/)
    assert.throws(() => assertBrowserWorktreeCandidateUnchanged(clean), /index flags|unresolved entries|resolved files/)
  })

  for (const absolute of [false, true]) {
    await t.test(`rejects ${absolute ? 'absolute' : 'relative'} root-escaping symlinks`, t => {
      const link = join(root, 'browser-escaping-link')
      t.after(() => rmSync(link, { force: true }))
      symlinkSync(absolute ? temporary : '..', link)
      assert.throws(capture, /symlink escapes its root/)
      assert.throws(() => assertBrowserWorktreeCandidateUnchanged(clean), /symlink escapes its root/)
    })
  }

  await t.test('rejects a root escape through an ignored directory symlink chain', t => {
    const directoryName = '.env.browser-directory'
    const directoryLink = join(root, directoryName)
    const target = join(temporary, 'browser-outside-target.txt')
    const linkName = 'browser-escaping-chain'
    const link = join(root, linkName)
    t.after(() => {
      for (const path of [link, directoryLink, target]) rmSync(path, { force: true })
    })
    writeFileSync(target, 'outside the captured repository\n')
    symlinkSync('..', directoryLink, 'dir')
    symlinkSync(`${directoryName}/browser-outside-target.txt`, link)
    assert.equal(statSync(directoryLink).isDirectory(), true)
    assert.equal(git('check-ignore', '--', directoryName).trim(), directoryName)
    assert.deepEqual(git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean), [linkName])
    assert.equal(realpathSync(link), realpathSync(target))
    assert.throws(capture, /symlink resolves outside its root/)
    assert.throws(() => assertBrowserWorktreeCandidateUnchanged(clean), /symlink resolves outside its root/)
  })

  await t.test('rejects an internal symlink whose terminal target is ignored and uncaptured', t => {
    const targetName = '.env.browser-target'
    const target = join(root, targetName)
    const linkName = 'browser-ignored-target-link'
    const link = join(root, linkName)
    t.after(() => {
      for (const path of [link, target]) rmSync(path, { force: true })
    })
    writeFileSync(target, 'inside the repository but absent from its capture\n')
    symlinkSync(targetName, link)
    assert.equal(git('check-ignore', '--', targetName).trim(), targetName)
    assert.deepEqual(git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean), [linkName])
    assert.equal(realpathSync(link), realpathSync(target))
    assert.throws(capture, /symlink target must be a captured file/)
    assert.throws(() => assertBrowserWorktreeCandidateUnchanged(clean), /symlink target must be a captured file/)
  })

  await t.test('binds the resolved target when an ignored intermediate symlink changes', t => {
    const intermediateName = '.env.browser-intermediate'
    const intermediate = join(root, intermediateName), link = join(root, 'browser-captured-chain')
    t.after(() => { for (const path of [link, intermediate]) rmSync(path, { force: true }) })
    symlinkSync(fixtureName, intermediate)
    symlinkSync(intermediateName, link)
    assert.equal(git('check-ignore', '--', intermediateName).trim(), intermediateName)
    const before = capture(), porcelain = status()
    rmSync(intermediate)
    symlinkSync('package.json', intermediate)
    assert.equal(status(), porcelain)
    assertContentChanged(before, capture())
  })

  const revision = execFileSync('git', ['-C', repositoryRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const baseline = () => assertMissionBrowserVerifierBaseline(root, repositoryRoot, revision)
  await t.test('unchanged committed verifier and every committed helper pass the tooling HEAD baseline', () => {
    assert.equal(git('rev-parse', 'HEAD').trim(), revision)
    const paths = git('ls-tree', '-r', '--name-only', '-z', revision, '--',
      'canvas/scripts/verify_agent_mission_browser_smoke.mjs', 'canvas/scripts/lib').split('\0').filter(Boolean)
    const result = baseline()
    assert.deepEqual(result, { revision, pathCount: paths.length })
    assert.equal(Object.isFrozen(result), true)
    assert.ok(paths.includes('canvas/scripts/verify_agent_mission_browser_smoke.mjs'))
    assert.ok(paths.includes('canvas/scripts/lib/exact-browser-smoke-source.mjs'))
  })

  for (const name of [
    'canvas/scripts/verify_agent_mission_browser_smoke.mjs',
    'canvas/scripts/lib/mission-card-face.mjs',
    'canvas/scripts/lib/game-flight-sim-browser-paths.mjs',
    'canvas/scripts/lib/exact-browser-smoke-source.mjs',
  ]) {
    await t.test(`rejects stable edited baseline bytes: ${name}`, t => {
      const path = join(root, name), original = readFileSync(path)
      t.after(() => writeFileSync(path, original))
      writeFileSync(path, Buffer.concat([original, Buffer.from('\n// Stable edited verifier fixture\n')]))
      const edited = capture()
      assert.equal(edited.dirty, true)
      assert.deepEqual(assertBrowserWorktreeCandidateUnchanged(edited), edited)
      assert.throws(baseline, { message: `Candidate verifier differs from committed baseline: ${name}` })
      assert.deepEqual(assertBrowserWorktreeCandidateUnchanged(edited), edited)
      writeFileSync(path, original)
      assert.deepEqual(readFileSync(path), original)
      assert.equal(baseline().revision, revision)
    })
  }

  for (const key of ['CI', 'GITHUB_ACTIONS']) {
    for (const value of ['1', ' 1 ', 'true', ' TRUE ', '\tTrUe\n']) {
      await t.test(`actual runner rejects ${key}=${JSON.stringify(value)} before resource setup`, () => {
        const entries = readdirSync(temporary).sort()
        // A missing candidate prevents browser setup even if this guard regresses.
        assert.throws(() => execFileSync(process.execPath, [runnerPath, '--worktree-candidate', join(temporary, 'missing-candidate')], {
          cwd: temporary, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000,
          env: { ...process.env, CI: '', GITHUB_ACTIONS: '', [key]: value,
            TMPDIR: temporary, TMP: temporary, TEMP: temporary,
            AG_MISSION_ARTIFACT_DIR: join(temporary, 'unpublished-observation') },
        }), error => {
          assert.equal(error.status, 1)
          assert.equal(error.signal, null)
          assert.match(error.stderr, /Local worktree proof cannot replace CI commit proof/)
          assert.equal(error.stdout, '', 'No resource setup or receipt logging may begin')
          return true
        })
        assert.deepEqual(readdirSync(temporary).sort(), entries, 'No temporary resource or receipt directories were created')
      })
    }
  }

  assert.equal(status(), '', 'Every fixture restores its own clone state')
  assert.equal(git('show-ref'), refsBefore, 'No fixture creates commits or changes refs')
  assert.deepEqual(capture(), clean)
})

test('mission runner retains the default clean exact-candidate gate', () => {
  const source = readFileSync(runnerPath, 'utf8')
  assert.match(source, /const localCandidate = args\.length === 2/)
  assert.match(source, /args\[0\] === '--worktree-candidate'/)
  const gate = /if \(!localCandidate\) assert\.equal\(git\('status', '--porcelain', '--untracked-files=all'\), '', 'Browser proof requires a clean exact candidate'\)/
  assert.match(source, gate)
  assert.ok(source.search(gate) < source.indexOf('await runLocalViteBrowserSmoke('))
  assert.match(source, /if \(!localCandidate\) assert\.equal\(git\('status', '--porcelain', '--untracked-files=all'\), '', 'Proof must preserve the source candidate'\)/)
})

test('local receipt follows browser success and unchanged assertions for both source roots', () => {
  const source = readFileSync(runnerPath, 'utf8')
  assert.match(source, /const sourceBefore = localCandidate \? captureBrowserWorktreeCandidate\(repositoryRoot\) : null/)
  assert.match(source, /const toolingBefore = localCandidate \? captureBrowserWorktreeCandidate\(toolingRoot\) : null/)
  const browser = source.indexOf('await runLocalViteBrowserSmoke(')
  const candidateCheck = source.indexOf('assertBrowserWorktreeCandidateUnchanged(sourceBefore)')
  const toolingCheck = source.indexOf('assertBrowserWorktreeCandidateUnchanged(toolingBefore)')
  const passedCheck = source.indexOf("assert.equal(evidence.status, 'passed')")
  const receipt = source.indexOf('const receipt =')
  const write = source.indexOf("await writeFile(join(artifactRoot, 'evidence.json'), JSON.stringify(receipt")
  assert.ok(browser >= 0 && candidateCheck > browser && toolingCheck > browser)
  assert.ok(receipt > candidateCheck && receipt > toolingCheck && passedCheck > browser && passedCheck < receipt)
  assert.ok(write > receipt, 'Never issue a receipt before either unchanged-source assertion')
  assert.match(source.slice(receipt, write), /schema: 'agentic-graph\/mission-worktree-proof\/v1', mode: 'local-worktree-content'/)
  assert.match(source.slice(receipt, write), /cleanCommitProof: false, releaseProof: false, sourceCandidate: sourceBefore, proofTooling: toolingBefore/)
  const cleanup = source.indexOf('  } finally {')
  const finalized = source.indexOf('  if (localCandidate) {', cleanup)
  assert.ok(cleanup > browser && finalized > cleanup)
  for (const operation of ['await host?.close()', 'stateStore?.close()', 'await rm(root, { recursive: true, force: true })']) {
    const position = source.indexOf(operation, cleanup)
    assert.ok(position > cleanup && position < finalized, `${operation} must precede post-finalization assertions`)
  }
  assert.ok(candidateCheck > finalized && toolingCheck > finalized && receipt > finalized)
  const baseline = source.indexOf('assertMissionBrowserVerifierBaseline(repositoryRoot, toolingRoot, toolingBefore.head)')
  assert.ok(baseline > source.indexOf('const toolingBefore =') && baseline < source.indexOf('await mkdtemp('))
  assert.match(source.slice(receipt, write), /verifierBaseline, dependencyContentProof: false, browserObservationDigest: digest\(observation\)/)
})

test('CI admission rejects before source reads or resource setup', () => {
  const source = readFileSync(runnerPath, 'utf8')
  const rejection = source.indexOf("assert.ok(!inCI, 'Local worktree proof cannot replace CI commit proof')")
  assert.ok(rejection >= 0)
  for (const operation of [
    "await readFile(join(repositoryRoot, 'package-lock.json'))", 'const sourceBefore =', 'await mkdtemp(',
    'createAgentToolkitMemoryStore()', 'createAgentResourceAdmission({', 'await createAgentSwarmSqliteStore(',
    'await startLocalAgentHost(', 'await runLocalViteBrowserSmoke(',
  ]) assert.ok(source.indexOf(operation) > rejection, `${operation} must follow CI rejection`)
})

test('actual runner finalization attempts every cleanup and publishes only after success', async t => {
  const source = readFileSync(runnerPath, 'utf8')
  const start = source.indexOf('  } finally {\n')
  const end = source.indexOf('\n}\nrun().catch(')
  assert.ok(start > source.indexOf('await runLocalViteBrowserSmoke(') && end > start)
  // Execute the runner's exact finally/receipt tail, not a reimplementation or the browser body.
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  const finalize = new AsyncFunction('dependencies', `
    const { browser, host, stateStore, rm, root, localCandidate, assertBrowserWorktreeCandidateUnchanged,
      sourceBefore, toolingBefore, readFile, join, process, assert, artifactRoot, verifierBaseline,
      digest, writeFile, console } = dependencies
    try { await browser()
    ${source.slice(start, end)}
  `)
  for (const failures of [[], ['browser'], ['host'], ['stateStore'], ['rm'], ['host', 'stateStore', 'rm']]) {
    await t.test(failures.length ? `no receipt when ${failures.join(', ')} fails` : 'receipt follows completed cleanup', async () => {
      const events = [], errors = new Map(failures.map(name => [name, new Error(`${name} failed`)]))
      const step = name => {
        events.push(name)
        if (errors.has(name)) throw errors.get(name)
      }
      const sourceBefore = { head: 'a'.repeat(40) }, toolingBefore = { head: 'b'.repeat(40) }
      const verifierBaseline = { revision: toolingBefore.head, pathCount: 2 }
      const observation = Buffer.from(JSON.stringify({ status: 'passed', sourceRevision: sourceBefore.head }))
      const root = '/fixture/runtime', artifactRoot = '/fixture/artifacts'
      const observationRoot = join(artifactRoot, 'browser-observation')
      let published = null
      const outcome = finalize({
        root, artifactRoot, sourceBefore, toolingBefore, verifierBaseline, localCandidate: true, assert, join,
        process: { env: { AG_MISSION_ARTIFACT_DIR: observationRoot } },
        browser: async () => step('browser'),
        host: { close: async () => { events.push('host:closing'); await Promise.resolve(); step('host') } },
        stateStore: { close: () => step('stateStore') },
        rm: async (path, options) => {
          assert.equal(path, root)
          assert.deepEqual(options, { recursive: true, force: true })
          events.push('rm:started'); await Promise.resolve(); step('rm')
        },
        assertBrowserWorktreeCandidateUnchanged: expected => {
          assert.ok(expected === sourceBefore || expected === toolingBefore)
          step(expected === sourceBefore ? 'candidate' : 'tooling')
        },
        readFile: async path => {
          assert.equal(path, join(observationRoot, 'evidence.json'))
          step('observation'); return observation
        },
        digest: bytes => { assert.equal(bytes, observation); return 'observation-digest' },
        writeFile: async (path, bytes, options) => {
          assert.equal(path, join(artifactRoot, 'evidence.json'))
          assert.deepEqual(options, { flag: 'wx' })
          step('receipt'); published = JSON.parse(bytes)
        },
        console: { log: (...args) => {
          assert.deepEqual(args, ['Local content-bound mission proof:', join(artifactRoot, 'evidence.json')])
          step('logged')
        } },
      })
      const cleanupEvents = ['browser', 'host:closing', 'host', 'stateStore', 'rm:started', 'rm']
      if (failures.length) {
        await assert.rejects(outcome, error => error === errors.get(failures.at(-1)))
        assert.deepEqual(events, cleanupEvents, 'Every cleanup is attempted; source checks and publication never begin')
        assert.equal(published, null)
      } else {
        await outcome
        assert.deepEqual(events, [...cleanupEvents, 'candidate', 'tooling', 'observation', 'receipt', 'logged'])
        assert.deepEqual(published, {
          status: 'passed', sourceRevision: sourceBefore.head,
          schema: 'agentic-graph/mission-worktree-proof/v1', mode: 'local-worktree-content',
          cleanCommitProof: false, releaseProof: false, sourceCandidate: sourceBefore, proofTooling: toolingBefore,
          verifierBaseline, dependencyContentProof: false, browserObservationDigest: 'observation-digest',
        })
      }
    })
  }
})
