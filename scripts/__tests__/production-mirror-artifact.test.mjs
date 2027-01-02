import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import './production-gateway.test.mjs'
import {
  createProductionMirrorArtifactManifest,
  productionMirrorArtifactEntries,
  productionMirrorArtifactManifestName,
  reconcileProductionMirrorArtifact,
} from '../production-mirror-artifact.mjs'
import {
  assertManagedDeletedPaths,
  assertTrackedDeletedPaths,
  removeEmptyLegacyMirrorDirectories,
  removePlannedMirrorFiles,
} from '../production-mirror-artifact-deletions.mjs'
import { assertSealedLegacyNamedFileInventory } from '../legacy-mirror-inventory.mjs'
import { LEGACY_MIRROR_LIVE_ONLY_EXACT_PATHS } from '../mirror-namespace-contract.mjs'
import { XR_V2_LEGACY_MIRROR_RELATIVE_PATHS } from '../xr-v2/production-publish-contract.mjs'
import { buildAgentReadyStaticFiles } from '../../cloudflare/pages/agentic-graph-agent-ready.mjs'
import { stageProductionMirrorArtifact } from '../production-mirror-artifact-entries.mjs'
import { buildAgentReadyHeaders } from '../pages-mirror-headers.mjs'
import { buildAgenticGraphRedirects } from '../production-pages-routing.mjs'
import { createAgenticBaseDemoArtifact } from '../build-agentic-base-demo.mjs'
import { applyAgenticBaseDemoSync, planAgenticBaseDemoSync } from '../sync-agentic-base-demo.mjs'

const isolatedGitEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
)

const runGit = (root, args) => execFileSync('git', args, {
  cwd: root,
  env: isolatedGitEnvironment,
})

const writeFile = async (root, relativePath, body) => {
  const filePath = path.resolve(root, relativePath)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, body)
}

const initializeRepository = root => {
  runGit(root, ['init', '--quiet', '--initial-branch=main'])
  runGit(root, ['config', 'core.excludesFile', '/dev/null'])
  runGit(root, ['config', 'user.name', 'Runtime Test'])
  runGit(root, ['config', 'user.email', 'runtime-test@example.com'])
  runGit(root, ['add', '-A'])
  runGit(root, ['commit', '--quiet', '-m', 'base'])
}

const createBaseMirror = async root => {
  const marker = '{"status":"old"}\n'
  for (const relativePath of Object.keys(await buildAgentReadyStaticFiles())) await writeFile(root, relativePath, 'old discovery\n')
  await Promise.all([
    writeFile(root, 'README.md', 'unrelated mirror content\n'),
    writeFile(root, '404.html', '<h1>old not found</h1>\n'),
    writeFile(root, 'index.html', '<h1>legacy root fallback</h1>\n'),
    writeFile(root, '.agentic-os/owner-projections.json', '{}\n'),
    writeFile(root, '.well-known/runtime-readiness.json', marker),
    writeFile(root, 'content/agentic-graph/.well-known/runtime-readiness.json', marker),
    writeFile(root, 'content/gamexr/index.html', 'old gamexr\n'),
    writeFile(root, 'content/MiaoXYZ/index.html', 'old generated MiaoXYZ\n'),
    writeFile(root, 'content/MiaoXYZ/.well-known/source-revision.json', '{"revision":"old"}\n'),
    writeFile(root, 'content/agentic-base/index.html', '<h1>old Base demo</h1>\n'),
    writeFile(root, 'content/agentic-sheets/index.html', '<h1>old Sheets fixture</h1>\n'),
    writeFile(root, 'content/agentic-gateway/index.html', '<h1>Gateway fixture</h1>\n'),
    writeFile(root, 'content/agentic-graph/assets/old/entry.js', 'old content asset\n'),
    writeFile(root, 'agentic-graph/assets/old/entry.js', 'old public asset\n'),
    writeFile(root, '81rv10/index.html', '<main id="root"></main>\n'),
    writeFile(root, 'pitch/agentic-drone-as-a-service/index.html', '<h1>Drone pitch</h1>\n'),
    writeFile(root, 'image/agentic-graph/video-frame/old.png', 'old canonical image\n'),
    writeFile(root, 'functions/health.js', 'export const health = true\n'),
    writeFile(root, 'canvas/runtime.mjs', 'export const canvas = true\n'),
    writeFile(root, 'contracts/semantic-key.js', 'export const contract = true\n'),
    writeFile(root, 'grph-shared/dist/runtime.js', 'export const shared = true\n'),
    writeFile(root, '_worker.js', 'export default {}\n'),
    writeFile(root, '_routes.json', '{}\n'),
    writeFile(root, '_headers', '/agentic-graph/*\n  X-Test: true\n'),
    writeFile(root, '_redirects', '/old /new 301\n'),
    writeFile(root, 'content/knowgrph/xr-v2/unrelated.txt', 'preserve sibling\n'),
  ])
}

test('Base demo route is deterministic, subpath-safe, and refuses unowned mirror files', async t => {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-base-demo-route-'))
  t.after(() => fs.rm(temporaryRoot, { recursive: true, force: true }))
  const sourceRoot = path.join(temporaryRoot, 'agentic-base')
  const graphRoot = path.join(temporaryRoot, 'agentic-graph')
  const mirrorRoot = path.join(temporaryRoot, 'mirror')
  await Promise.all([fs.mkdir(sourceRoot), fs.mkdir(graphRoot), fs.mkdir(mirrorRoot)])
  await Promise.all([
    writeFile(sourceRoot, 'LICENSE', 'MIT License\n'),
    writeFile(sourceRoot, 'src/index.mjs', "export { value } from './nested.mjs'\n"),
    writeFile(sourceRoot, 'src/nested.mjs', 'export const value = 1\n'),
    writeFile(sourceRoot, 'demo/index.html', [
      '<!doctype html>',
      '<html><head>',
      '    <link rel="manifest" href="/demo/manifest.webmanifest">',
      '    <link rel="stylesheet" href="/demo/styles.css?v=5">',
      '    <link rel="stylesheet" href="/demo/toolbar.css">',
      '    <title>agentic-base local demo</title>',
      '</head><body><script type="module" src="/demo/app.mjs?v=5"></script></body></html>',
    ].join('\n')),
    writeFile(sourceRoot, 'demo/app.mjs', [
      "import { value } from '../src/index.mjs';",
      "navigator.serviceWorker.register('/sw.js');",
      'document.body.dataset.value = value;',
    ].join('\n')),
    writeFile(sourceRoot, 'demo/styles.css', 'body { color: #123; }\n'),
    writeFile(sourceRoot, 'packages/views-react/src/controls/toolbar.css', '.bar { gap: 0; }\n'),
    writeFile(sourceRoot, 'demo/manifest.webmanifest', JSON.stringify({ start_url: '/demo/', scope: '/demo/' })),
    writeFile(sourceRoot, 'sw.js', [
      "const CACHE = 'agentic-base-app-v5';",
      "const ASSETS = ['/','/demo/','/src/index.mjs'];",
      'self.addEventListener("install", () => {});',
    ].join('\n')),
  ])
  initializeRepository(sourceRoot)
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8' }).trim()
  const sourcePin = {
    schema: 'agentic-graph/base-demo-source/v1',
    repository: 'https://github.com/huijoohwee/agentic-base',
    revision,
  }
  const artifact = await createAgenticBaseDemoArtifact({ graphRoot, sourceRoot, sourcePin })
  const readArtifact = relativePath => artifact.files.get(relativePath).toString('utf8')
  assert.match(readArtifact('index.html'), /agentic-base-source-revision/)
  assert.doesNotMatch(readArtifact('index.html'), /(?:href|src)="\/(?:demo|src)\//)
  assert.match(readArtifact('index.html'), /href="\.\/manifest\.webmanifest"/)
  assert.match(readArtifact('app.mjs'), /from '\.\/src\/index\.mjs'/)
  assert.match(readArtifact('app.mjs'), /register\('\.\/sw\.js'\)/)
  assert.deepEqual(JSON.parse(readArtifact('manifest.webmanifest')), { start_url: './', scope: './' })
  assert.match(readArtifact('sw.js'), new RegExp('agentic-base-route-' + revision))
  assert.match(readArtifact('sw.js'), /"\.\/src\/nested\.mjs"/)
  assert.equal(readArtifact('toolbar.css'), '.bar { gap: 0; }\n')
  assert.match(readArtifact('sw.js'), /"\.\/styles\.css\?v=5"/)
  assert.ok(artifact.totalBytes < 1024 * 1024)

  const firstPlan = await planAgenticBaseDemoSync({ graphRoot, sourceRoot, sourcePin, mirrorRoot })
  assert.equal(firstPlan.hasDrift, true)
  await applyAgenticBaseDemoSync(firstPlan)
  assert.equal(await fs.readFile(path.join(mirrorRoot, 'content/agentic-base/index.html'), 'utf8'), readArtifact('index.html'))
  assert.equal((await planAgenticBaseDemoSync({ graphRoot, sourceRoot, sourcePin, mirrorRoot })).hasDrift, false)
  await writeFile(mirrorRoot, 'content/agentic-base/unowned.txt', 'preserve me\n')
  await assert.rejects(
    planAgenticBaseDemoSync({ graphRoot, sourceRoot, sourcePin, mirrorRoot }),
    /Unowned files exist in Base demo route/,
  )

  const redirects = buildAgenticGraphRedirects({ existing: '', rootFiles: [] })
  assert.match(redirects, /\/agentic-base\/ \/content\/agentic-base\/index\.html 200/)
  assert.match(redirects, /\/agentic-base\/\* \/content\/agentic-base\/:splat 200/)
  assert.equal((redirects.match(/\/agentic-base\/ \/content\/agentic-base\/index\.html 200/g) || []).length, 1)
  const headers = buildAgentReadyHeaders({
    existing: '',
    artifacts: {},
    agentReadyHomepageLinkHeaderValue: '</agentic-graph/>; rel="canonical"',
    productionRuntimeReadinessHeaderLines: [],
  })
  const baseHeaderSelectors = headers.split(/\r?\n/)
    .filter(line => line.startsWith('/') && /(?:^|\/)agentic-base(?:\/|$)/.test(line))
  const headerLines = headers.split(/\r?\n/)
  assert.deepEqual(baseHeaderSelectors, [
    '/content/agentic-base/index.html',
    '/content/agentic-base/manifest.webmanifest',
    '/content/agentic-base/sw.js',
  ])
  for (const route of baseHeaderSelectors) {
    assert.equal(
      headerLines[headerLines.indexOf(route) + 1],
      '  Cache-Control: no-store, no-cache, no-transform, must-revalidate, max-age=0',
    )
  }
})

test('the uploaded and reconciled artifact carries generated discovery aliases and preserves unrelated metadata', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-discovery-artifact-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const mirror = path.join(root, 'mirror'), target = path.join(root, 'target'), artifact = path.join(root, 'artifact')
  await fs.mkdir(mirror)
  await createBaseMirror(mirror)
  await writeFile(mirror, '.well-known/unrelated.json', '{"preserve":true}\n')
  await writeFile(mirror, '81rv10/proposals/keep.md', 'authored proposal\n')
  initializeRepository(mirror)
  runGit(root, ['clone', '--quiet', mirror, target])
  await writeFile(mirror, 'content/gamexr/index.html', 'reviewed GameXR\n')
  await writeFile(mirror, 'content/MiaoXYZ/index.html', 'generated MiaoXYZ\n')
  await writeFile(mirror, 'content/MiaoXYZ/.well-known/source-revision.json', '{"revision":"e0080f11a6004e6cb07e6c0ee6c37d237edfae29"}\n')
  const generated = await buildAgentReadyStaticFiles()
  for (const [name, value] of Object.entries(generated)) await writeFile(mirror, name, value.body)
  const productEntry = '<main id="root"></main><script type="module" src="/agentic-graph/assets/current.js"></script>\n'
  await writeFile(mirror, '81rv10/index.html', productEntry)
  await createProductionMirrorArtifactManifest({ mirrorRoot: mirror })
  await stageProductionMirrorArtifact({ mirrorRoot: mirror, artifactRoot: artifact })
  assert.equal(await fs.readFile(path.join(artifact, 'content/agentic-gateway/index.html'), 'utf8'), '<h1>Gateway fixture</h1>\n')
  assert.equal(await fs.readFile(path.join(artifact, 'content/gamexr/index.html'), 'utf8'), 'reviewed GameXR\n')
  assert.equal(await fs.readFile(path.join(artifact, 'content/MiaoXYZ/index.html'), 'utf8'), 'generated MiaoXYZ\n')
  assert.equal(await fs.readFile(path.join(artifact, 'content/MiaoXYZ/.well-known/source-revision.json'), 'utf8'), '{"revision":"e0080f11a6004e6cb07e6c0ee6c37d237edfae29"}\n')
  assert.equal(await fs.readFile(path.join(artifact, '81rv10/index.html'), 'utf8'), productEntry)
  assert.equal(await fs.readFile(path.join(artifact, 'pitch/agentic-drone-as-a-service/index.html'), 'utf8'), '<h1>Drone pitch</h1>\n')
  await assert.rejects(fs.stat(path.join(artifact, '81rv10/proposals/keep.md')), { code: 'ENOENT' })
  await assert.rejects(fs.stat(path.join(artifact, '.well-known/unrelated.json')), { code: 'ENOENT' })
  await reconcileProductionMirrorArtifact({ artifactRoot: artifact, mirrorRoot: target })
  assert.equal(await fs.readFile(path.join(target, 'content/gamexr/index.html'), 'utf8'), 'reviewed GameXR\n')
  assert.equal(await fs.readFile(path.join(target, 'content/MiaoXYZ/index.html'), 'utf8'), 'generated MiaoXYZ\n')
  assert.equal(await fs.readFile(path.join(target, 'content/MiaoXYZ/.well-known/source-revision.json'), 'utf8'), '{"revision":"e0080f11a6004e6cb07e6c0ee6c37d237edfae29"}\n')
  assert.equal(await fs.readFile(path.join(target, 'content/agentic-gateway/index.html'), 'utf8'), '<h1>Gateway fixture</h1>\n')
  for (const [name, value] of Object.entries(generated)) assert.equal(await fs.readFile(path.join(target, name), 'utf8'), value.body, name)
  assert.equal(await fs.readFile(path.join(target, '81rv10/index.html'), 'utf8'), productEntry)
  assert.equal(await fs.readFile(path.join(target, '81rv10/proposals/keep.md'), 'utf8'), 'authored proposal\n')
  assert.equal(await fs.readFile(path.join(target, '.well-known/unrelated.json'), 'utf8'), '{"preserve":true}\n')
  await assert.rejects(stageProductionMirrorArtifact({ mirrorRoot: mirror, artifactRoot: artifact }), { code: 'EEXIST' })
})

const copyArtifactEntries = async (mirrorRoot, artifactRoot) => {
  for (const relativePath of productionMirrorArtifactEntries) {
    const sourcePath = path.resolve(mirrorRoot, relativePath)
    const targetPath = path.resolve(artifactRoot, relativePath)
    const sourceStat = await fs.stat(sourcePath)
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    await fs.cp(sourcePath, targetPath, { force: true, recursive: sourceStat.isDirectory() })
  }
  await fs.copyFile(
    path.resolve(mirrorRoot, productionMirrorArtifactManifestName),
    path.resolve(artifactRoot, productionMirrorArtifactManifestName),
  )
}

test('reconciliation copies hidden readiness markers and removes tracked stale assets', async t => {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-production-artifact-'))
  t.after(() => fs.rm(temporaryRoot, { force: true, recursive: true }))
  const verifiedMirror = path.resolve(temporaryRoot, 'verified-mirror')
  const deployMirror = path.resolve(temporaryRoot, 'deploy-mirror')
  const artifactRoot = path.resolve(temporaryRoot, 'artifact')
  await fs.mkdir(verifiedMirror, { recursive: true })
  await fs.mkdir(artifactRoot, { recursive: true })
  await createBaseMirror(verifiedMirror)
  await fs.mkdir(path.resolve(verifiedMirror, 'functions', 'agenticgraph'), { recursive: true })
  initializeRepository(verifiedMirror)
  await fs.cp(verifiedMirror, deployMirror, { recursive: true })

  await Promise.all([
    fs.rm(path.resolve(verifiedMirror, 'index.html')),
    fs.rm(path.resolve(verifiedMirror, 'content/agentic-graph/assets/old'), { force: true, recursive: true }),
    fs.rm(path.resolve(verifiedMirror, 'agentic-graph/assets/old'), { force: true, recursive: true }),
  ])
  const marker = '{"status":"verified-build"}\n'
  await Promise.all([
    writeFile(verifiedMirror, '404.html', '<h1>canonical not found</h1>\n'),
    writeFile(verifiedMirror, 'README.md', 'source-owned mirror README\n'),
    writeFile(verifiedMirror, '.well-known/runtime-readiness.json', marker),
    writeFile(verifiedMirror, 'content/agentic-graph/.well-known/runtime-readiness.json', marker),
    writeFile(verifiedMirror, 'content/agentic-graph/assets/new/entry.js', 'new content asset\n'),
    writeFile(verifiedMirror, 'agentic-graph/assets/new/entry.js', 'new public asset\n'),
    writeFile(verifiedMirror, 'image/agentic-graph/video-frame/frame.png', 'canonical frame\n'),
  ])
  await createProductionMirrorArtifactManifest({ mirrorRoot: verifiedMirror })
  await copyArtifactEntries(verifiedMirror, artifactRoot)
  const manifest = await reconcileProductionMirrorArtifact({ artifactRoot, mirrorRoot: deployMirror })

  assert.deepEqual(manifest.deletedPaths, [
    'agentic-graph/assets/old/entry.js',
    'content/agentic-graph/assets/old/entry.js',
    'index.html',
  ].sort())
  await assert.rejects(fs.stat(path.resolve(deployMirror, 'index.html')), { code: 'ENOENT' })
  await assert.rejects(fs.stat(path.resolve(deployMirror, 'content/agentic-graph/assets/old/entry.js')), { code: 'ENOENT' })
  await assert.rejects(fs.stat(path.resolve(deployMirror, 'agentic-graph/assets/old/entry.js')), { code: 'ENOENT' })
  await assert.rejects(fs.stat(path.resolve(deployMirror, 'functions/agenticgraph')), { code: 'ENOENT' })
  assert.equal(
    await fs.readFile(path.resolve(deployMirror, 'content/knowgrph/xr-v2/unrelated.txt'), 'utf8'),
    'preserve sibling\n',
  )
  assert.deepEqual(await fs.readdir(path.resolve(deployMirror, 'content/agentic-graph/assets')), ['new'])
  assert.deepEqual(await fs.readdir(path.resolve(deployMirror, 'agentic-graph/assets')), ['new'])
  assert.equal(await fs.readFile(path.resolve(deployMirror, 'README.md'), 'utf8'), 'source-owned mirror README\n')
  assert.equal(await fs.readFile(path.resolve(deployMirror, '404.html'), 'utf8'), '<h1>canonical not found</h1>\n')
  assert.equal(await fs.readFile(path.resolve(deployMirror, 'content/agentic-graph/.well-known/runtime-readiness.json'), 'utf8'), marker)
  assert.equal(await fs.readFile(path.resolve(deployMirror, '.well-known/runtime-readiness.json'), 'utf8'), marker)
  assert.equal(await fs.readFile(path.resolve(deployMirror, 'agentic-graph/assets/new/entry.js'), 'utf8'), 'new public asset\n')
  assert.equal(await fs.readFile(path.resolve(deployMirror, 'image/agentic-graph/video-frame/frame.png'), 'utf8'), 'canonical frame\n')
})

test('reconciliation streams exact large Git blobs and live files', async t => {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-production-artifact-large-'))
  t.after(() => fs.rm(temporaryRoot, { force: true, recursive: true }))
  const verifiedMirror = path.resolve(temporaryRoot, 'verified-mirror')
  const deployMirror = path.resolve(temporaryRoot, 'deploy-mirror')
  const artifactRoot = path.resolve(temporaryRoot, 'artifact')
  await fs.mkdir(verifiedMirror, { recursive: true })
  await fs.mkdir(artifactRoot, { recursive: true })
  await createBaseMirror(verifiedMirror)
  const largeBytes = Buffer.alloc((2 * 1024 * 1024) + 17)
  for (let index = 0; index < largeBytes.length; index += 1) largeBytes[index] = index % 251
  const expectedDigest = createHash('sha256').update(largeBytes).digest('hex')
  await writeFile(verifiedMirror, 'index.html', largeBytes)
  initializeRepository(verifiedMirror)
  await fs.cp(verifiedMirror, deployMirror, { recursive: true })

  await fs.rm(path.resolve(verifiedMirror, 'index.html'))
  await writeFile(verifiedMirror, 'agentic-graph/assets/large.bin', largeBytes)
  const { manifest } = await createProductionMirrorArtifactManifest({ mirrorRoot: verifiedMirror })
  await copyArtifactEntries(verifiedMirror, artifactRoot)
  await reconcileProductionMirrorArtifact({ artifactRoot, mirrorRoot: deployMirror })

  assert.deepEqual(manifest.deletedPaths, ['index.html'])
  await assert.rejects(fs.stat(path.resolve(deployMirror, 'index.html')), { code: 'ENOENT' })
  const deployedBytes = await fs.readFile(path.resolve(deployMirror, 'agentic-graph/assets/large.bin'))
  assert.equal(deployedBytes.byteLength, largeBytes.byteLength)
  assert.equal(createHash('sha256').update(deployedBytes).digest('hex'), expectedDigest)
  assert.ok(deployedBytes.equals(largeBytes))
})

test('legacy directory cleanup removes only empty explicit roots', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-empty-legacy-root-'))
  t.after(() => fs.rm(root, { force: true, recursive: true }))
  await fs.mkdir(path.resolve(root, 'agenticgraph', 'nested'), { recursive: true })
  await fs.mkdir(path.resolve(root, 'image', 'knowgrph'), { recursive: true })
  await writeFile(root, 'content/knowgrph/unrelated.txt', 'preserve\n')

  await removeEmptyLegacyMirrorDirectories({ root })

  await assert.rejects(fs.stat(path.resolve(root, 'agenticgraph')), { code: 'ENOENT' })
  await assert.rejects(fs.stat(path.resolve(root, 'image/knowgrph')), { code: 'ENOENT' })
  assert.equal(await fs.readFile(path.resolve(root, 'content/knowgrph/unrelated.txt'), 'utf8'), 'preserve\n')
})

test('manifest creation rejects deletions outside the production artifact boundary', async t => {
  const mirrorRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-production-artifact-boundary-'))
  t.after(() => fs.rm(mirrorRoot, { force: true, recursive: true }))
  await writeFile(mirrorRoot, 'outside-artifact-boundary.md', 'protected\n')
  initializeRepository(mirrorRoot)
  await fs.rm(path.resolve(mirrorRoot, 'outside-artifact-boundary.md'))

  await assert.rejects(
    createProductionMirrorArtifactManifest({ mirrorRoot }),
    /Production sync deleted unmanaged path: outside-artifact-boundary\.md/,
  )
})

test('manifest creation rejects an unlisted legacy XR sibling deletion', async t => {
  const mirrorRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-production-artifact-xr-boundary-'))
  t.after(() => fs.rm(mirrorRoot, { force: true, recursive: true }))
  await writeFile(mirrorRoot, 'content/knowgrph/xr-v2/unrelated.txt', 'protected\n')
  initializeRepository(mirrorRoot)
  await fs.rm(path.resolve(mirrorRoot, 'content/knowgrph/xr-v2/unrelated.txt'))

  await assert.rejects(
    createProductionMirrorArtifactManifest({ mirrorRoot }),
    /Production sync deleted unmanaged path: content\/knowgrph\/xr-v2\/unrelated\.txt/,
  )
})

test('manifest creation rejects a byte-modified sealed legacy XR deletion', async t => {
  const mirrorRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-production-artifact-xr-content-'))
  t.after(() => fs.rm(mirrorRoot, { force: true, recursive: true }))
  const relativePath = XR_V2_LEGACY_MIRROR_RELATIVE_PATHS[0]
  await writeFile(mirrorRoot, relativePath, 'operator-authored replacement bytes\n')
  initializeRepository(mirrorRoot)
  await fs.rm(path.resolve(mirrorRoot, relativePath))

  await assert.rejects(
    createProductionMirrorArtifactManifest({ mirrorRoot }),
    /Legacy XR v2 file inventory content drifted/,
  )
})

test('manifest creation rejects a partial legacy image inventory before it can be deleted', async t => {
  const mirrorRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-production-artifact-image-boundary-'))
  t.after(() => fs.rm(mirrorRoot, { force: true, recursive: true }))
  await writeFile(mirrorRoot, 'image/agenticgraph/unlisted.png', 'protected\n')
  initializeRepository(mirrorRoot)
  await fs.rm(path.resolve(mirrorRoot, 'image/agenticgraph/unlisted.png'))

  await assert.rejects(
    createProductionMirrorArtifactManifest({ mirrorRoot }),
    /Legacy mirror root inventory drifted for image\/agenticgraph/,
  )
})

test('manifest creation rejects the ignored live legacy file when Git tracks it', async t => {
  const mirrorRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-production-artifact-live-only-'))
  t.after(() => fs.rm(mirrorRoot, { force: true, recursive: true }))
  await writeFile(mirrorRoot, LEGACY_MIRROR_LIVE_ONLY_EXACT_PATHS[0], 'must remain live-only\n')
  initializeRepository(mirrorRoot)

  await assert.rejects(
    createProductionMirrorArtifactManifest({ mirrorRoot }),
    /Ignored live legacy path must not be tracked by Git/,
  )
})

test('artifact deletion helpers require complete sealed paths and tracked files', () => {
  assert.throws(
    () => assertManagedDeletedPaths({
      deletedPaths: [],
      sealedLegacyPaths: new Set(['image/agenticgraph/video-frame/frame.png']),
      isManagedPath: () => true,
      label: 'Production artifact',
    }),
    /did not retire every sealed legacy path/,
  )
  assert.throws(
    () => assertTrackedDeletedPaths({
      deletedPaths: ['functions'],
      trackedPaths: new Set(['functions/health.js']),
      label: 'Production artifact',
    }),
    /deletion is not a tracked base file: functions/,
  )
  assert.throws(
    () => assertSealedLegacyNamedFileInventory({ relativePaths: ['agenticgraph-unexpected.md'] }),
    /Legacy named-file inventory contains an unexpected, missing, or partially retired path/,
  )
})

test('planned deletion preserves a replacement introduced after identity quarantine', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-delete-race-'))
  t.after(() => fs.rm(root, { force: true, recursive: true }))
  const relativePath = 'index.html'
  const original = Buffer.from('admitted legacy bytes\n')
  const replacement = Buffer.from('concurrent replacement bytes\n')
  await writeFile(root, relativePath, original)

  let failure
  try {
    await removePlannedMirrorFiles({
      root,
      entries: [{ relativePath, sha256: createHash('sha256').update(original).digest('hex') }],
      label: 'Production artifact deletion',
      onFilesQuarantined: async () => fs.writeFile(path.join(root, relativePath), replacement),
    })
  } catch (error) {
    failure = error
  }

  assert.equal(failure?.code, 'mirror_deletion_exclusive_ownership_lost')
  assert.equal(failure?.name, 'ProductionMirrorDeletionError')
  assert.equal(failure?.details?.preserved?.length, 1)
  assert.ok(failure.details.preserved[0].quarantinePath.startsWith(`${root}${path.sep}`))
  assert.ok((await fs.readFile(failure.details.preserved[0].quarantinePath)).equals(original))
  assert.ok((await fs.readFile(path.join(root, relativePath))).equals(replacement))
})

test('planned deletion reports an exact committed recovery receipt when quarantine purge fails', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-delete-purge-'))
  t.after(() => fs.rm(root, { force: true, recursive: true }))
  const entries = [
    { relativePath: 'index.html', body: Buffer.from('first admitted bytes\n') },
    { relativePath: 'legacy.html', body: Buffer.from('second admitted bytes\n') },
  ].map(entry => ({
    ...entry,
    sha256: createHash('sha256').update(entry.body).digest('hex'),
  }))
  for (const entry of entries) await writeFile(root, entry.relativePath, entry.body)
  let purgeCalls = 0
  let failure
  try {
    await removePlannedMirrorFiles({
      root,
      entries,
      label: 'Production artifact deletion',
      purgeQuarantineFile: async filePath => {
        purgeCalls += 1
        if (purgeCalls === 2) throw new Error('injected quarantine purge failure')
        await fs.unlink(filePath)
      },
    })
  } catch (error) {
    failure = error
  }

  assert.equal(failure?.code, 'mirror_deletion_committed_cleanup_required')
  assert.equal(failure?.details?.committed, true)
  assert.deepEqual(failure?.details?.purged, ['index.html'])
  assert.equal(failure?.details?.preserved?.length, 1)
  assert.equal(failure.details.preserved[0].relativePath, 'legacy.html')
  assert.equal(failure.details.preserved[0].sha256, entries[1].sha256)
  assert.ok((await fs.readFile(failure.details.preserved[0].quarantinePath)).equals(entries[1].body))
  for (const entry of entries) {
    await assert.rejects(fs.lstat(path.join(root, entry.relativePath)), { code: 'ENOENT' })
  }
})

test('reconciliation rejects and preserves a deleted path that reappears after commit', async t => {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-graph-delete-reappear-'))
  t.after(() => fs.rm(temporaryRoot, { force: true, recursive: true }))
  const verifiedMirror = path.resolve(temporaryRoot, 'verified-mirror')
  const deployMirror = path.resolve(temporaryRoot, 'deploy-mirror')
  const artifactRoot = path.resolve(temporaryRoot, 'artifact')
  await fs.mkdir(verifiedMirror, { recursive: true })
  await fs.mkdir(artifactRoot, { recursive: true })
  await createBaseMirror(verifiedMirror)
  initializeRepository(verifiedMirror)
  await fs.cp(verifiedMirror, deployMirror, { recursive: true })
  const relativePath = 'agentic-graph/assets/old/entry.js'
  await fs.rm(path.resolve(verifiedMirror, relativePath))
  await createProductionMirrorArtifactManifest({ mirrorRoot: verifiedMirror })
  await copyArtifactEntries(verifiedMirror, artifactRoot)
  const replacement = Buffer.from('concurrent replacement after deletion commit\n')

  await assert.rejects(
    reconcileProductionMirrorArtifact({
      artifactRoot,
      mirrorRoot: deployMirror,
      onDeletionCommitted: async () => writeFile(deployMirror, relativePath, replacement),
    }),
    (error) => error?.code === 'mirror_deletion_path_reappeared'
      && error?.details?.committed === true
      && error?.details?.relativePath === relativePath,
  )
  assert.ok((await fs.readFile(path.resolve(deployMirror, relativePath))).equals(replacement))
})
