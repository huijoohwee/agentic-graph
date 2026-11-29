import { resolveAgenticCanvasOsDocsRoot, resolveAgenticOsDocPath } from '../mcp/agentic-canvas-os-docs-runtime.js'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import {
  encodePublishedDocShareToken,
  resolvePublishedDocIdentity,
} from '../canvas/src/features/canvas/canvasDocShareToken.mjs'
import { LIVE_CANVAS_HERO_SOURCE_SESSION_KEY } from '../canvas/src/features/canvas/liveCanvasHeroSourceSelectionContract.mjs'
import { validateProductionRuntimeReadiness } from './production-runtime-readiness.mjs'
import { AGENTIC_OS_WORKSPACE_SEED_INVENTORY } from './workspace-seed-authority.mjs'
import { readReviewedGatewayPromptPresets, verifyHomePromptCatalog } from './production-prompt-catalog.mjs'
import { openWorkspaceFolder, readVisibleWorkspaceSeedInventory } from './production-workspace-inventory.mjs'

const normalizeOrigin = value => {
  const url = new URL(String(value || 'https://airvio.co'))
  url.pathname = '/'
  url.search = ''
  url.hash = ''
  return url.toString().replace(/\/$/, '')
}

const browserOrigin = normalizeOrigin(process.env.PRODUCTION_ORIGIN)
const markerOrigin = normalizeOrigin(process.env.PRODUCTION_MARKER_ORIGIN || browserOrigin)
const expectedSourceRevision = String(process.env.RELEASE_SHA || '').trim()
const expectedManifestDigest = String(process.env.PRODUCTION_IMMUTABLE_MANIFEST_DIGEST || '').trim()
const browserHeadless = String(process.env.PRODUCTION_BROWSER_HEADLESS || 'true').trim() !== 'false'
if (!/^[0-9a-f]{40}$/.test(expectedSourceRevision)) throw new Error('RELEASE_SHA must be an exact lowercase 40-character SHA')
if (!/^[0-9a-f]{64}$/.test(expectedManifestDigest)) {
  throw new Error('PRODUCTION_IMMUTABLE_MANIFEST_DIGEST must be an exact lowercase SHA-256 digest')
}

const fetchMarker = async pathname => {
  const response = await fetch(`${markerOrigin}${pathname}`, {
    headers: { accept: 'application/json', 'cache-control': 'no-cache' },
  })
  const body = await response.text()
  assert.equal(response.status, 200, `${pathname} must return 200`)
  assert.match(response.headers.get('content-type') || '', /^application\/json\b/i)
  return { body, marker: JSON.parse(body) }
}

const verifyXrV2DepthConfigRoutes = async () => {
  const bodies = []
  for (const pathname of [
    '/xr-v2/models/depth-anything-v2-small/config.json',
    '/agentic-graph/xr-v2/models/depth-anything-v2-small/config.json',
  ]) {
    const response = await fetch(`${markerOrigin}${pathname}`, {
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
      cache: 'no-store',
    })
    const body = await response.text()
    assert.equal(response.status, 200, `${pathname} must return 200`)
    assert.match(response.headers.get('content-type') || '', /^application\/json\b/i)
    const config = JSON.parse(body)
    assert.equal(config.model_type, 'depth_anything')
    bodies.push(body)
  }
  assert.equal(bodies[0], bodies[1], 'XR v2 config route bodies must be byte-identical')
}

const PHYSICS_PLAYGROUND_PATTERN = /Physics runtime running with (?:ball|rocket) selected\./
const WEBGL_SOFTWARE_RENDERING_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader-webgl',
  '--enable-unsafe-swiftshader',
]

const isCanvasReady = text => text.length > 200
  && !text.includes('Preparing canvas view...')
  && !text.includes('Switching document:')
  && !text.includes('Switching document...')
  && PHYSICS_PLAYGROUND_PATTERN.test(text)

const waitForCanvas = async (resolveBody, { timeoutMs = 45_000 } = {}) => {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  let lastText = ''
  let lastBody = null
  while (Date.now() < deadline) {
    try {
      const body = await resolveBody()
      lastBody = body
      const text = await body.innerText({ timeout: 2_000 })
      lastText = text
      if (isCanvasReady(text)) return text
      if (text.includes('Canvas source unavailable')) break
    } catch (error) {
      // Document selection replaces the frame; re-resolve it until the selected canvas owns the page.
      lastError = error
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  const observedText = lastText.replace(/\s+/g, ' ').trim()
  const detail = observedText ? ` Last observed body text length: ${observedText.length}.` : ''
  let diagnostics = null
  if (lastBody) {
    try {
      diagnostics = await lastBody.page().evaluate(() => {
        const attributes = selector => Array.from(document.querySelectorAll(selector)).slice(0, 12).map(element => {
          const phase = element.getAttribute('data-kg-source-authority-phase')
          return {
            names: Array.from(element.attributes)
              .filter(attribute => attribute.name.startsWith('data-kg-'))
              .map(attribute => attribute.name)
              .sort(),
            phase: ['idle', 'resolving', 'ready', 'error', 'blocked', 'loading', 'loaded'].includes(phase) ? phase : null,
          }
        })
        const matchingStorageKeys = Object.keys(window.localStorage)
          .filter(key => /kg|canvas|graph|source|workspace/i.test(key))
        const bodyText = String(document.body?.innerText || '').replace(/\s+/g, ' ').trim()
        return {
          route: window.location.pathname === '/' ? 'home'
            : /\/agentic-graph\/?$/.test(window.location.pathname) ? 'canvas'
              : window.location.pathname.startsWith('/agentic-graph/share/') ? 'shared-canvas' : 'other',
          queryParameterCount: new URLSearchParams(window.location.search).size,
          sourceAuthority: attributes('[data-kg-source-authority-phase]'),
          playground: attributes('[data-kg-xr-playground-hud="1"]'),
          sceneRoots: attributes('[data-kg-xr-scene-media-drop="1"]'),
          sourceAuthorityErrors: Array.from(document.querySelectorAll('[data-kg-source-authority-error]'))
            .slice(0, 4)
            .map(element => String(element.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1_000)),
          heavyRuntimeIntentCount: document.querySelectorAll('[data-kg-canvas-heavy-runtime-intent]').length,
          canvasCount: document.querySelectorAll('canvas').length,
          matchingStorageKeyCount: matchingStorageKeys.length,
          matchingStorageValueLengths: matchingStorageKeys.map(key => String(window.localStorage.getItem(key) || '').length),
          bodyTextLength: bodyText.length,
          physicsRuntimeReady: /Physics runtime running with (?:ball|rocket) selected\./.test(bodyText),
        }
      })
    } catch {
      diagnostics = { unavailable: true }
    }
  }
  throw new Error(`Canvas did not reach a stable ready state within ${timeoutMs}ms.${detail} Diagnostics: ${JSON.stringify(diagnostics)}`, { cause: lastError })
}

const resolveHomeCanvasFrames = page => page.frames().filter(candidate => {
    if (candidate === page.mainFrame()) return false
    try {
      const url = new URL(candidate.url())
      return url.pathname.replace(/\/$/, '') === '/agentic-graph'
        && url.searchParams.get('kgPreview') === '1'
    } catch {
      return false
    }
  })

const resolveHomeCanvasBody = async page => {
  const frame = resolveHomeCanvasFrames(page).at(-1)
  // The Home startup handoff may promote the selected canvas into the top-level surface.
  return frame ? frame.locator('body') : page.locator('body')
}

const readHomeSourceAuthority = async page => {
  const frames = resolveHomeCanvasFrames(page)
  const targets = frames.length > 0 ? frames : [page]
  const evidenceByTarget = await Promise.all(targets.map(async target => ({
    url: target.url(),
    ...await target.evaluate(() => ({
      prematureSceneMounts: window.__kgHomeSourceAuthorityEvidence || [],
      sceneAuthorityMounts: window.__kgHomeXrSceneAuthorityEvidence || [],
      sceneRootCount: document.querySelectorAll('[data-kg-xr-scene-media-drop="1"]').length,
      documentLoadedRootCount: document.querySelectorAll(
        '[data-kg-xr-scene-media-drop="1"][data-kg-xr-document-loaded="1"]',
      ).length,
      canvasCount: document.querySelectorAll('[data-kg-xr-scene-media-drop="1"] canvas').length,
      sceneAuthorities: Array.from(document.querySelectorAll('[data-kg-xr-scene-media-drop="1"]'))
        .map(element => element.getAttribute('data-kg-xr-scene-authority')),
      emptyWorldCount: document.querySelectorAll('[data-kg-xr-empty-world="1"]').length,
      gameStageCount: document.querySelectorAll('[data-kg-game-fps-stage]').length,
      viewportLabels: Array.from(document.querySelectorAll('[data-kg-canvas-viewport-root="1"]'))
        .map(element => element.getAttribute('aria-label')),
      heavyRuntimeIntents: Array.from(document.querySelectorAll('[data-kg-canvas-heavy-runtime-intent]'))
        .map(element => element.getAttribute('data-kg-canvas-heavy-runtime-intent')),
      bodyTextTail: String(document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(-500),
    })),
  })))
  return evidenceByTarget.reduce((total, evidence) => ({
    targetUrls: [...total.targetUrls, evidence.url],
    prematureSceneMounts: [...total.prematureSceneMounts, ...evidence.prematureSceneMounts],
    sceneAuthorityMounts: [...total.sceneAuthorityMounts, ...evidence.sceneAuthorityMounts],
    sceneRootCount: total.sceneRootCount + evidence.sceneRootCount,
    documentLoadedRootCount: total.documentLoadedRootCount + evidence.documentLoadedRootCount,
    canvasCount: total.canvasCount + evidence.canvasCount,
    sceneAuthorities: [...total.sceneAuthorities, ...evidence.sceneAuthorities],
    emptyWorldCount: total.emptyWorldCount + evidence.emptyWorldCount,
    gameStageCount: total.gameStageCount + evidence.gameStageCount,
    viewportLabels: [...total.viewportLabels, ...evidence.viewportLabels],
    heavyRuntimeIntents: [...total.heavyRuntimeIntents, ...evidence.heavyRuntimeIntents],
    bodyTextTail: evidence.bodyTextTail || total.bodyTextTail,
  }), {
    targetUrls: [],
    prematureSceneMounts: [],
    sceneAuthorityMounts: [],
    sceneRootCount: 0,
    documentLoadedRootCount: 0,
    canvasCount: 0,
    sceneAuthorities: [],
    emptyWorldCount: 0,
    gameStageCount: 0,
    viewportLabels: [],
    heavyRuntimeIntents: [],
    bodyTextTail: '',
  })
}

const waitForHomeSourceAuthority = async page => {
  const deadline = Date.now() + 30_000
  let lastEvidence = null
  let lastError = null
  while (Date.now() < deadline) {
    try {
      lastEvidence = await readHomeSourceAuthority(page)
      if (
        lastEvidence.sceneRootCount === 1
        && lastEvidence.documentLoadedRootCount === 1
        && lastEvidence.canvasCount === 1
      ) return lastEvidence
    } catch (error) {
      // The remote-document handoff may replace the frame; always re-resolve it on the next poll.
      lastError = error
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(
    `Home source authority did not stabilize: ${JSON.stringify(lastEvidence)}`,
    { cause: lastError },
  )
}

const waitForHomePromptSelection = async (trigger, presetId) => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (await trigger.getAttribute('data-value') === presetId) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(`Home did not select reviewed prompt preset ${presetId}`)
}

const selectHomePromptPreset = async (page, presetId) => {
  const fieldset = page.locator('[data-kg-live-canvas-hero-prompt-presets="true"]')
  const trigger = fieldset.getByRole('button', { name: 'Prompt preset', exact: true })
  await trigger.waitFor({ state: 'visible', timeout: 30_000 })
  const choose = async id => {
    await trigger.click()
    const menu = page.getByRole('menu', { name: 'Prompt preset', exact: true })
    await menu.waitFor({ state: 'visible', timeout: 10_000 })
    const choice = menu.locator(`[role="menuitemradio"][value="${id}"]`)
    await choice.waitFor({ state: 'visible', timeout: 10_000 })
    await choice.click()
    await menu.waitFor({ state: 'hidden', timeout: 10_000 })
    await waitForHomePromptSelection(trigger, id)
  }
  if (await trigger.getAttribute('data-value') === presetId) {
    await trigger.click()
    const menu = page.getByRole('menu', { name: 'Prompt preset', exact: true })
    await menu.waitFor({ state: 'visible', timeout: 10_000 })
    const alternatives = menu.locator(`[role="menuitemradio"]:not([value="${presetId}"])`)
    assert.ok(await alternatives.count() > 0, `Home catalog must expose an explicit alternative before ${presetId}`)
    const alternativeId = await alternatives.first().getAttribute('value')
    assert.ok(alternativeId, 'Home catalog alternative must expose a stable preset identifier')
    await menu.press('Escape')
    await menu.waitFor({ state: 'hidden', timeout: 10_000 })
    await choose(alternativeId)
  }
  await choose(presetId)
}


const waitForWorkspaceSeedInventory = async page => {
  const explorer = page.locator('aside[aria-label="Markdown Explorer"]')
  if (!await explorer.isVisible()) {
    await page.getByRole('button', { name: 'Workspace View', exact: true }).click()
    const editorWorkspace = page.getByRole('button', { name: 'Editor Workspace', exact: true })
    await editorWorkspace.waitFor({ state: 'visible', timeout: 45_000 })
    await editorWorkspace.click()
  }
  await explorer.waitFor({ state: 'visible', timeout: 45_000 })
  const sourceFilesSection = explorer.locator('section[aria-label="Source Files"]')
  await sourceFilesSection.waitFor({ state: 'visible', timeout: 45_000 })
  const sourceFilesToggle = sourceFilesSection.getByRole('button', { name: 'Source Files', exact: true })
  if (await sourceFilesToggle.getAttribute('aria-expanded') === 'false') await sourceFilesToggle.click()
  const sourceFilesContent = sourceFilesSection.locator('section[aria-label="Source Files content"]')
  await sourceFilesContent.waitFor({ state: 'visible', timeout: 45_000 })
  await openWorkspaceFolder(sourceFilesContent, 'docs')
  const seedFolder = await openWorkspaceFolder(sourceFilesContent, 'workspace-seeds')
  const expected = [...AGENTIC_OS_WORKSPACE_SEED_INVENTORY].sort()
  const deadline = Date.now() + 45_000
  let observed = []
  while (Date.now() < deadline) {
    observed = await readVisibleWorkspaceSeedInventory(seedFolder)
    if (JSON.stringify(observed) === JSON.stringify(expected)) return observed
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(
    `Explorer Source Files workspace-seeds inventory mismatch: expected=${JSON.stringify(expected)} observed=${JSON.stringify(observed)}`,
  )
}

const markerAtApex = await fetchMarker('/.well-known/runtime-readiness.json')
const markerAtApp = await fetchMarker('/agentic-graph/.well-known/runtime-readiness.json')
assert.equal(markerAtApex.body, markerAtApp.body, 'apex and /agentic-graph readiness markers must be byte-identical')
await validateProductionRuntimeReadiness(markerAtApex.marker, {
  sourceRevision: expectedSourceRevision,
  immutableManifestDigest: expectedManifestDigest,
})
for (const missingPath of [
  `/agentic-graph-release-missing-${expectedSourceRevision}.png`,
  `/agentic-graph-release-missing-${expectedSourceRevision}.js`,
  `/agentic-graph-release-missing-${expectedSourceRevision}/`,
  '/index.html',
  '/hackamap/',
]) {
  const missingResponse = await fetch(`${markerOrigin}${missingPath}`, {
    cache: 'no-store',
    redirect: 'manual',
  })
  const missingBody = await missingResponse.text()
  assert.equal(missingResponse.status, 404, 'missing assets must not resolve through the apex Home app shell')
  assert.match(missingResponse.headers.get('content-type') || '', /^text\/html\b/i)
  assert.match(missingBody, /<h1>Not found<\/h1>/)
  assert.doesNotMatch(missingBody, /\/agentic-graph\/assets\//)
}
const siblingAppResponse = await fetch(`${markerOrigin}/singabldr/`, { cache: 'no-store' })
const siblingAppBody = await siblingAppResponse.text()
assert.equal(siblingAppResponse.status, 200, 'the Pages 404 boundary must preserve the sibling Singabldr app')
assert.match(siblingAppResponse.headers.get('content-type') || '', /^text\/html\b/i)
assert.match(siblingAppBody, /<title>Singabldr<\/title>/)
const siblingManifestResponse = await fetch(`${markerOrigin}/singabldr/manifest.webmanifest`, {
  cache: 'no-store',
})
assert.equal(siblingManifestResponse.status, 200, 'the Pages 404 boundary must preserve sibling static assets')
assert.equal((await siblingManifestResponse.json()).name, 'Singabldr')
const siblingWorkerResponse = await fetch(`${markerOrigin}/singabldr/sw.js`, { cache: 'no-store' })
assert.equal(siblingWorkerResponse.status, 200, 'the Pages 404 boundary must preserve the sibling worker')
assert.match(siblingWorkerResponse.headers.get('content-type') || '', /javascript/i)

await verifyXrV2DepthConfigRoutes()

const catalogPath = 'agentic-canvas-os/docs/PROMPT-PRESETS.md'
const catalogResponse = await fetch(`https://airvio.co/api/storage/doc/kgws%3Acanonical-docs/${encodeURIComponent(catalogPath)}`, {
  signal: AbortSignal.timeout(10_000), cache: 'no-store', headers: { accept: 'text/markdown' },
})
assert.equal(catalogResponse.status, 200, 'published prompt catalog must return 200 before browser startup')
const catalogBytes = Buffer.from(await catalogResponse.arrayBuffer())
const catalogSource = await fs.readFile(resolveAgenticOsDocPath({ absoluteDocsRoot: resolveAgenticCanvasOsDocsRoot(), fileName: 'PROMPT-PRESETS.md' }))
assert.equal(createHash('sha256').update(catalogBytes).digest('hex'), createHash('sha256').update(catalogSource).digest('hex'),
  'published prompt catalog differs from the exact reviewed docs source')
const gatewayPresets = await readReviewedGatewayPromptPresets()
const demoSource = await fs.readFile(new URL('../docs/workspace-seeds/demo.md', import.meta.url))

const browser = await chromium.launch({
  channel: 'chrome',
  headless: browserHeadless,
  // Release proof runs only the trusted immutable candidate and needs WebGL on GPU-less CI hosts.
  args: WEBGL_SOFTWARE_RENDERING_ARGS,
})
const context = await browser.newContext({ serviceWorkers: 'block' })
const { attachBrowserPreflightIsolation } = await import('./production-browser-preflight.mjs')
await attachBrowserPreflightIsolation(context)
const installHomeSourceAuthorityEvidence = targetContext => targetContext.addInitScript(() => {
  const prematureSceneMounts = []
  const sceneAuthorityMounts = []
  const observedSceneRoots = new WeakSet()
  const recordSceneAuthorityMount = () => {
    const sceneRoots = document.querySelectorAll('[data-kg-xr-scene-media-drop="1"]')
    for (const root of sceneRoots) {
      if (observedSceneRoots.has(root)) continue
      observedSceneRoots.add(root)
      sceneAuthorityMounts.push({
        authority: root.getAttribute('data-kg-xr-scene-authority'),
        documentLoaded: root.getAttribute('data-kg-xr-document-loaded'),
      })
    }
  }
  const recordPrematureSceneMount = () => {
    recordSceneAuthorityMount()
    const sceneRoots = document.querySelectorAll('[data-kg-xr-scene-media-drop="1"]')
    const canonicalSourceReady = document.querySelector('[data-kg-xr-physics-run-ready="full-frame"]')
      || Array.from(sceneRoots).every(root => root.getAttribute('data-kg-xr-document-loaded') === '1')
    if (sceneRoots.length === 0 || canonicalSourceReady) return
    prematureSceneMounts.push({
      rootCount: sceneRoots.length,
      documentLoaded: Array.from(sceneRoots).map(root => root.getAttribute('data-kg-xr-document-loaded')),
      sceneAuthorities: Array.from(sceneRoots).map(root => root.getAttribute('data-kg-xr-scene-authority')),
      emptyWorldCount: document.querySelectorAll('[data-kg-xr-empty-world="1"]').length,
      gameStageCount: document.querySelectorAll('[data-kg-game-fps-stage]').length,
    })
  }
  new MutationObserver(recordPrematureSceneMount).observe(document, {
    attributes: true,
    childList: true,
    subtree: true,
    attributeFilter: [
      'data-kg-xr-document-loaded',
      'data-kg-xr-physics-run-ready',
      'data-kg-xr-scene-authority',
      'data-kg-xr-scene-media-drop',
    ],
  })
  Object.defineProperty(window, '__kgHomeSourceAuthorityEvidence', {
    configurable: false,
    get: () => prematureSceneMounts.slice(),
  })
  Object.defineProperty(window, '__kgHomeXrSceneAuthorityEvidence', {
    configurable: false,
    get: () => sceneAuthorityMounts.slice(),
  })
})
await installHomeSourceAuthorityEvidence(context)
const pageErrors = []
const poisonedModules = []
const browserAssetScripts = []
const trackBrowserContext = targetContext => {
  targetContext.on('page', page => page.on('pageerror', error => pageErrors.push(error.message)))
  targetContext.on('response', response => {
    const request = response.request()
    const contentType = String(response.headers()['content-type'] || '').toLowerCase()
    const url = new URL(response.url())
    if (request.resourceType() === 'script' && url.pathname.startsWith('/agentic-graph/assets/')) {
      browserAssetScripts.push(url.pathname)
    }
    if (request.resourceType() === 'script' && contentType.includes('text/html')) {
      poisonedModules.push(response.url())
    }
  })
}
trackBrowserContext(context)

let staleSelectionContext = null
let workspaceContext = null
try {
  const home = await context.newPage()
  await home.goto(`${browserOrigin}/?kgReleaseProof=${expectedSourceRevision}`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
  await home.locator('h1').filter({ hasText: 'Map intent' }).waitFor({ state: 'visible', timeout: 30_000 })
  const heading = await home.locator('h1').innerText()
  for (const phrase of ['Map intent', 'Run agents', 'Get results']) assert.ok(heading.includes(phrase))
  await verifyHomePromptCatalog(home, gatewayPresets, demoSource)
  await selectHomePromptPreset(home, 'xr-physics')
  const heroFrameElement = home.locator('iframe[data-kg-live-canvas-hero-selected-embed="true"]')
  await heroFrameElement.waitFor({ state: 'attached', timeout: 30_000 })
  const heroFrameSrc = await heroFrameElement.getAttribute('src')
  assert.ok(heroFrameSrc, 'Home must mount the canonical shared-canvas iframe')
  assert.equal(new URL(heroFrameSrc, browserOrigin).searchParams.get('kgPreview'), '1')
  const heroCanvasText = await waitForCanvas(() => resolveHomeCanvasBody(home))
  assert.match(heroCanvasText, PHYSICS_PLAYGROUND_PATTERN)
  assert.match(heroCanvasText, /Beach Ball/)
  assert.match(heroCanvasText, /Rocket/)
  assert.doesNotMatch(heroCanvasText, /Validation seed fallback/)
  const homeSourceAuthority = await waitForHomeSourceAuthority(home)
  assert.deepEqual(homeSourceAuthority.prematureSceneMounts, [], 'Home mounted an XR world before canonical source readiness')
  assert.ok(homeSourceAuthority.sceneAuthorityMounts.length > 0, 'Home must record its first XR scene authority')
  assert.deepEqual(
    homeSourceAuthority.sceneAuthorityMounts.map(mount => mount.authority),
    homeSourceAuthority.sceneAuthorityMounts.map(() => 'native-controller'),
    `Home recovered from a non-canonical XR scene owner: ${JSON.stringify(homeSourceAuthority.sceneAuthorityMounts)}`,
  )
  assert.equal(homeSourceAuthority.sceneRootCount, 1, 'Home must retain exactly one canonical XR scene root')
  assert.equal(homeSourceAuthority.documentLoadedRootCount, 1, 'Home XR scene root must own the loaded source document')
  assert.equal(homeSourceAuthority.canvasCount, 1, 'Home must retain exactly one canonical XR Canvas')
  assert.deepEqual(homeSourceAuthority.sceneAuthorities, ['native-controller'], 'Home canonical Physics must retain native-controller scene authority')
  assert.equal(homeSourceAuthority.emptyWorldCount, 0, 'Home must never retain an empty-world fallback')
  assert.equal(homeSourceAuthority.gameStageCount, 0, 'Home must not activate Game Mode before explicit invocation')

  const canonicalHomeIdentity = resolvePublishedDocIdentity({
    shareUrl: new URL(heroFrameSrc, browserOrigin).toString(),
    appBasePath: '/agentic-graph',
  })
  assert.ok(canonicalHomeIdentity?.canonicalPath, 'Home iframe must expose a decodable canonical document identity')
  const conflictingShareToken = encodePublishedDocShareToken({
    canonicalPath: `${canonicalHomeIdentity.canonicalPath}.conflicting`,
  })
  staleSelectionContext = await browser.newContext({ serviceWorkers: 'block' })
  await attachBrowserPreflightIsolation(staleSelectionContext)
  await staleSelectionContext.addInitScript(({ key, selection }) => {
    if (window.location.pathname === '/') {
      window.sessionStorage.setItem(key, JSON.stringify(selection))
    }
  }, {
    key: LIVE_CANVAS_HERO_SOURCE_SESSION_KEY,
    selection: {
      sourcePath: canonicalHomeIdentity.canonicalPath,
      embedUrl: `${browserOrigin}/agentic-graph/share/${conflictingShareToken}?kgPreview=1`,
    },
  })
  await installHomeSourceAuthorityEvidence(staleSelectionContext)
  trackBrowserContext(staleSelectionContext)
  const staleHome = await staleSelectionContext.newPage()
  await staleHome.goto(`${browserOrigin}/?kgReleaseProof=${expectedSourceRevision}`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
  await staleHome.locator('h1').filter({ hasText: 'Map intent' }).waitFor({ state: 'visible', timeout: 30_000 })
  const retainedSelection = await staleHome.evaluate(key => window.sessionStorage.getItem(key), LIVE_CANVAS_HERO_SOURCE_SESSION_KEY)
  assert.equal(retainedSelection, null, 'persisted source conflict must be removed at the Home source owner')
  await verifyHomePromptCatalog(staleHome, gatewayPresets, demoSource)
  await selectHomePromptPreset(staleHome, 'xr-physics')
  const staleHeroFrame = staleHome.locator('iframe[data-kg-live-canvas-hero-selected-embed="true"]')
  await staleHeroFrame.waitFor({ state: 'attached', timeout: 30_000 })
  const staleHeroFrameSrc = await staleHeroFrame.getAttribute('src')
  assert.ok(staleHeroFrameSrc, 'Home must recover a canonical iframe from a persisted source conflict')
  const recoveredIdentity = resolvePublishedDocIdentity({
    shareUrl: new URL(staleHeroFrameSrc, browserOrigin).toString(),
    appBasePath: '/agentic-graph',
  })
  assert.deepEqual(recoveredIdentity, canonicalHomeIdentity, 'persisted source conflict must recover the canonical Home document')
  const recoveredCanvasText = await waitForCanvas(() => resolveHomeCanvasBody(staleHome))
  assert.match(recoveredCanvasText, PHYSICS_PLAYGROUND_PATTERN)
  const recoveredSourceAuthority = await waitForHomeSourceAuthority(staleHome)
  assert.deepEqual(recoveredSourceAuthority.prematureSceneMounts, [], 'stale Home source recovery mounted a premature XR world')
  assert.deepEqual(
    recoveredSourceAuthority.sceneAuthorityMounts.map(mount => mount.authority),
    recoveredSourceAuthority.sceneAuthorityMounts.map(() => 'native-controller'),
    `stale Home source recovery constructed a fallback XR owner: ${JSON.stringify(recoveredSourceAuthority.sceneAuthorityMounts)}`,
  )
  assert.equal(recoveredSourceAuthority.sceneRootCount, 1, 'stale Home source recovery must retain one XR root')
  assert.equal(recoveredSourceAuthority.canvasCount, 1, 'stale Home source recovery must retain one Canvas')
  assert.equal(recoveredSourceAuthority.emptyWorldCount, 0, 'stale Home source recovery must never mount empty-world')
  assert.equal(recoveredSourceAuthority.gameStageCount, 0, 'stale Home source recovery must never mount Game fallback')

  // Both Home proofs have finished. Release their XR canvases before exercising
  // the Editor Workspace so the browser gate measures one active scene at a time.
  await home.close()
  await staleSelectionContext.close()
  staleSelectionContext = null

  // Home preset selection writes browser state. Keep the workspace route proof
  // in a fresh context so its bootstrap cannot inherit Home's IndexedDB work.
  workspaceContext = await browser.newContext({ serviceWorkers: 'block' })
  await attachBrowserPreflightIsolation(workspaceContext)
  trackBrowserContext(workspaceContext)
  const app = await workspaceContext.newPage()
  // The root-alias graph route is the documented way to suppress Home's live
  // canvas hero before opening the Editor Workspace.  `kgReleaseProof` alone
  // is Home-owned, so it retains the hero and leaves the workspace unavailable.
  await app.goto(`${browserOrigin}/?kgPath=%2Fagentic-graph%2F&openEditorWorkspace=1&kgReleaseProof=${expectedSourceRevision}`, { waitUntil: 'domcontentloaded', timeout: 45_000 })
  const appText = await waitForCanvas(() => app.locator('body'), { timeoutMs: 90_000 })
  assert.match(appText, PHYSICS_PLAYGROUND_PATTERN)
  assert.match(appText, /Beach Ball/)
  const workspaceSeedInventory = await waitForWorkspaceSeedInventory(app)
  assert.deepEqual(workspaceSeedInventory, [...AGENTIC_OS_WORKSPACE_SEED_INVENTORY].sort())
  assert.ok(browserAssetScripts.length > 0, 'browser proof must load exact-revision agentic-graph JavaScript assets')
  const exactReleaseAssetPrefix = `/agentic-graph/assets/${expectedSourceRevision}/`
  const scriptsOutsideExactReleaseNamespace = [
    ...new Set(browserAssetScripts.filter(pathname => !pathname.startsWith(exactReleaseAssetPrefix))),
  ]
  assert.deepEqual(
    scriptsOutsideExactReleaseNamespace,
    [],
    `browser loaded JavaScript outside the exact release namespace: ${scriptsOutsideExactReleaseNamespace.join(', ')}`,
  )
  assert.deepEqual(poisonedModules, [], `JavaScript module requests returned HTML: ${poisonedModules.join(', ')}`)
  assert.deepEqual(pageErrors, [], `uncaught browser errors: ${pageErrors.join(' | ')}`)
} catch (error) {
  console.error(JSON.stringify({
    schema: 'agentic-graph/browser-fidelity-diagnostics/v1',
    sourceRevision: expectedSourceRevision,
    pageErrors: pageErrors.slice(-10),
    poisonedModules: poisonedModules.slice(-10),
    loadedReleaseAssetCount: browserAssetScripts.length,
  }))
  throw error
} finally {
  await workspaceContext?.close()
  await staleSelectionContext?.close()
  await browser.close()
}

process.stdout.write(`${JSON.stringify({
  status: 'passed',
  browserOrigin,
  markerOrigin,
  sourceRevision: markerAtApex.marker.source.revision,
  agenticCanvasOsRevision: markerAtApex.marker.agenticCanvasOs.revision,
  artifactDigest: markerAtApex.marker.artifact.digest,
})}\n`)
