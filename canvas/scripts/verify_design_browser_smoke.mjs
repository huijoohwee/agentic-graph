import { selectMenuOption } from './lib/select-menu-option.mjs'
import { BASE_FLOATING_PANEL_ROOT_SELECTOR, dismissVisibleFloatingPanel, closePanelRegion } from './lib/panel-close-helpers.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { runLocalViteBrowserSmoke } from './lib/run-local-vite-browser-smoke.mjs'
import { findLocalChromiumExecutable } from './lib/local-chromium-executable.mjs'

const script = fileURLToPath(import.meta.url), canvasRoot = resolve(dirname(script), '..')
const repositoryRoot = resolve(canvasRoot, '..')
const git = (...args) => execFileSync('git', ['-C', repositoryRoot, ...args], { encoding: 'utf8' }).trim()
const output = join(repositoryRoot, 'data/outputs/design-browser-smoke')

function sectionKeyAlignment(control) {
  return control.evaluate(el => {
    const row = el.closest('.agentic-ktv-row'), section = row.closest('.agentic-panel-section')
    const title = section.querySelector(':scope > .agentic-panel-section-header > .agentic-panel-section-title')
    const left = node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().left }
    return { delta: left(title) - left(row.querySelector('dt')), overflow: section.scrollWidth > section.clientWidth + 1 }
  })
}

async function verify() {
  const browser = await chromium.launch({ headless: true,
    executablePath: findLocalChromiumExecutable('', chromium.executablePath()) || undefined })
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, hasTouch: true,
    reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: true })
  const page = await context.newPage(), errors = [], externalRequests = []
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') console.error('Browser console:', message.text()) })
  const base = process.env.AG_DESIGN_SMOKE_BASE_URL
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (!['data:', 'blob:'].includes(url.protocol) && url.origin !== base) {
      externalRequests.push(url.origin + url.pathname); await route.abort(); return
    }
    await route.continue()
  })
  await page.route('**/api/agent-swarm/workspace-source', route => route.fulfill({ contentType: 'application/json',
    headers: { 'cache-control': 'no-store' }, body: '{"code":"workspace_source_unselected"}' }))
  try {
    await page.goto(base + '/?kgPath=%2Fagentic-graph%2F', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: /^Canvas View Mode:/ }).first().waitFor({ timeout: 120000 })
    await page.waitForFunction(async () => {
      const { readSourceFilesBootstrapReady } = await import('/src/features/source-files/sourceFilesBootstrapReadiness.ts')
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
      const { useMarkdownExplorerStore } = await import('/src/features/markdown-explorer/store.ts')
      const state = useGraphStore.getState(), path = useMarkdownExplorerStore.getState().activePath
      return readSourceFilesBootstrapReady() && state.historyIndex >= 0 && !!path
        && state.sourceFiles[0]?.source?.path === `workspace:${path}`
    }, undefined, { timeout: 120000 })
    // Finish seed activation, then dismiss overlays from front to back through rendered controls.
    const floatingPanel = page.locator(`${BASE_FLOATING_PANEL_ROOT_SELECTOR}:not([data-kg-strybldr-bottom-timeline-panel])`).first()
    await floatingPanel.waitFor({ state: 'visible' })
    assert.equal(await dismissVisibleFloatingPanel(page, floatingPanel), true, 'Expected seed floating panel must close through its rendered control')
    const timeline = page.getByRole('complementary', { name: 'Strybldr Timeline', exact: true })
    assert.equal(await timeline.locator(':scope > .agentic-base-floating-panel-inner > header.agentic-panel-header').count(), 1, 'BottomPanel must reuse the Design System panel header')
    assert.equal(await timeline.getByRole('tablist', { name: 'Bottom panel views', exact: true }).count(), 1)
    await timeline.getByRole('button', { name: 'Close', exact: true }).click()
    await timeline.waitFor({ state: 'detached' })
    console.log('Design browser: canvas ready')
    // Central roles remain inspectable after their local setters are removed.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('tabpanel', { name: 'Settings', exact: true })
    await page.getByRole('textbox', { name: 'Search settings…', exact: true }).fill('icon')
    const expectedRoles = await page.evaluate(async () => Object.keys(
      (await import('/src/lib/ui/theme-tokens.ts')).UI_ICON_APPEARANCE))
    const sharedRoles = settings.locator('output[data-shared-icon-role]')
    await sharedRoles.first().waitFor()
    assert.deepEqual((await sharedRoles.evaluateAll(nodes => nodes.map(node => node.dataset.sharedIconRole))).sort(),
      expectedRoles.sort(), 'Every central icon role must survive the actual settings visibility filter')
    assert.equal(await sharedRoles.locator('input, select, button').count(), 0, 'Central roles must remain read-only')
    assert.equal(await sharedRoles.locator('svg[role="img"][aria-label="Shared design role"]').count(), expectedRoles.length)
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      assert.equal(await settings.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true,
        'Shared icon settings must fit the responsive panel')
      const alignment = await sectionKeyAlignment(sharedRoles.first())
      assert.ok(Math.abs(alignment.delta) < 1 && !alignment.overflow, 'MainPanel section title must align with KTV Key text')
    }
    await closePanelRegion(page.getByRole('complementary', { name: 'Main panel', exact: true }), page)
    await page.evaluate(async () => {
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
      useGraphStore.getState().setFloatingPanelView('renderer')
      useGraphStore.getState().setFloatingPanelOpen(true)
    })
    await floatingPanel.getByRole('heading', { name: 'Renderer', level: 2 }).waitFor()
    const collapse = floatingPanel.getByRole('button', { name: 'Collapse All', exact: true })
    if (await collapse.isVisible()) await collapse.click()
    await floatingPanel.getByRole('button', { name: 'Expand All', exact: true }).click()
    const fieldControls = [floatingPanel.getByRole('slider', { name: 'Voxel Idle Rotate Speed', exact: true }),
      floatingPanel.getByRole('checkbox', { name: 'Voxel Animation', exact: true }),
      floatingPanel.getByRole('button', { name: 'Node Sizing', exact: true })]
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      const alignment = await sectionKeyAlignment(floatingPanel.getByRole('checkbox', { name: 'Enable Effects', exact: true }))
      assert.ok(Math.abs(alignment.delta) < 1 && !alignment.overflow, 'FloatingPanel section title must align with KTV Key text')
      const rows = await Promise.all(fieldControls.map(control => control.evaluate(el => {
        const row = el.closest('dl'), value = row.querySelector('.agentic-ktv-value')
        return { height: row.getBoundingClientRect().height,
          cells: [...row.children].map(cell => ({ x: cell.getBoundingClientRect().x, width: cell.getBoundingClientRect().width })),
          minimum: getComputedStyle(value).minBlockSize,
          singleLineHeight: parseFloat(getComputedStyle(value).getPropertyValue('--agentic-control-height'))
            + parseFloat(getComputedStyle(row).paddingTop) + parseFloat(getComputedStyle(row).paddingBottom),
          controlRole: getComputedStyle(value).getPropertyValue('--agentic-control-height').trim(),
          overflow: row.scrollWidth > row.clientWidth + 1 }
      })))
      assert.ok(rows.every(row => Math.abs(row.height - rows[2].height) < 1), 'Range, checkbox and select must share KTV row height')
      if (width === 1280) assert.ok(rows.every(row => Math.abs(row.height - row.singleLineHeight) < 1),
        'Nested section insets must retain desktop single-line KTV geometry')
      assert.ok(rows.every(row => JSON.stringify(row.cells) === JSON.stringify(rows[2].cells)), 'KTV columns must align across control kinds')
      assert.ok(rows.every(row => row.minimum === row.controlRole && !row.overflow), 'KTV value minimum must reuse the shared control role and fit')
    }
    assert.equal(await fieldControls[1].evaluate(el => el.closest('dl').querySelector('.agentic-ktv-type svg').getAttribute('aria-label')), 'Boolean')
    const linksHeader = floatingPanel.getByRole('button', { name: /^Edges and particles/ })
    const arrowLength = floatingPanel.getByRole('slider', { name: 'Arrow Length', exact: true })
    const arrowLengthValue = await arrowLength.inputValue()
    await linksHeader.press('Enter'); await arrowLength.waitFor({ state: 'hidden' })
    await linksHeader.press('Space'); await arrowLength.waitFor({ state: 'visible' })
    assert.equal(await arrowLength.inputValue(), arrowLengthValue, 'Shared header keyboard collapse must retain field values')
    assert.equal(await dismissVisibleFloatingPanel(page, floatingPanel), true)
    await page.evaluate(async () => {
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
      useGraphStore.setState({ workspaceViewMode: 'canvas', canvasRenderMode: '2d', canvas2dRenderer: 'd3',
        markdownDocumentName: 'design-review.md', markdownDocumentText: '---\ndesign:\n  intent: Clear local review\n---\n# Design review',
        graphData: { type: 'Graph', metadata: { kind: 'markdown', source: 'markdown:design-review.md' },
          nodes: [{ id: 'design-card', label: 'Design card', type: 'Frame', properties: {
            fill: '#ffffff', color: '#777777', backgroundColor: '#ffffff', opacity: 1,
            designTokens: { fill: 'canvas-accent' },
          } }], edges: [] }, graphDataRevision: 100 })
    })
    const inspect = () => page.evaluate(async () => {
      const { getAgenticGraphWebMcpToolRegistry } = await import('/src/features/agent-ready/webMcpToolRegistry.ts')
      return getAgenticGraphWebMcpToolRegistry().execute('agentic-graph.inspect_local_canvas_topology', {})
    })
    assert.equal((await inspect()).design.status, 'inactive')
    await page.getByRole('button', { name: /^Canvas View Mode:/ }).first().click()
    await page.getByRole('button', { name: '2D Renderer: Design', exact: true }).click()
    await page.evaluate(async () => {
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
      useGraphStore.getState().setFloatingPanelView('design')
      useGraphStore.getState().setFloatingPanelOpen(true)
    })
    const panel = page.locator(BASE_FLOATING_PANEL_ROOT_SELECTOR).getByRole('region', { name: 'Design panel', exact: true })
    await panel.getByRole('button', { name: 'Open Tokens', exact: true }).click()
    const review = panel.getByRole('region', { name: 'Design Tokens', exact: true })
    await review.getByRole('heading', { name: 'Design token review' }).waitFor()
    const geometry = () => page.evaluate(async () => {
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts'), state = useGraphStore.getState()
      return { positions: state.designFramePosById, sizes: state.designFrameSizeById, history: state.designHistoryByGraphMetaKey }
    })
    console.log('Design browser: review ready')
    const initialGeometry = await geometry()
    const receipts = []
    for (const [width, theme] of [[360, 'light'], [360, 'black'], [360, 'dark'], [1280, 'light'], [1280, 'black'], [1280, 'dark']]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate(async theme => {
        const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
        const store = useGraphStore.getState()
        store.setDarkThemeVariant(theme === 'dark' ? 'dark-blue' : 'black')
        store.setThemeMode(theme === 'light' ? 'light' : 'dark')
      }, theme)
      await review.getByText(new RegExp('^' + theme + ' ·')).waitFor()
      const projection = (await inspect()).design
      assert.equal(projection.status, 'ready'); assert.equal(projection.theme, theme)
      assert.equal(await review.getAttribute('data-design-context-key'), projection.semanticKey)
      assert.ok(projection.audit.findings.some(f => f.nodeId === 'design-card'))
      const dimensions = await review.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth }))
      assert.ok(dimensions.scroll <= dimensions.client + 1, 'Design review must not overflow horizontally')
      const viewport = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }))
      assert.ok(viewport.scroll <= viewport.width + 1, 'Design review must not cause page-level horizontal overflow')
      const toolbarGeometry = await page.getByRole('navigation', { name: 'Main Toolbar', exact: true }).evaluate(el => {
        const bounds = el.getBoundingClientRect(), style = getComputedStyle(el)
        return { height: bounds.height, rowHeight: parseFloat(style.getPropertyValue('--agentic-row-height')),
          controlsFit: [...el.querySelectorAll('button')].filter(button => button.getClientRects().length).every(button => {
            const control = button.getBoundingClientRect()
            return control.top >= bounds.top && control.bottom <= bounds.bottom
          }) }
      })
      assert.ok(toolbarGeometry.rowHeight > 0, 'Shared toolbar row height must resolve')
      assert.ok(Math.abs(toolbarGeometry.height - toolbarGeometry.rowHeight) < 1, 'Compact toolbar must match shared row height')
      assert.equal(toolbarGeometry.controlsFit, true, 'Toolbar controls must fit within shared row height')
      const format = review.getByRole('button', { name: 'Export format' })
      await selectMenuOption(format, 'context-json')
      const button = review.getByRole('button', { name: 'Export locally' })
      const box = await button.boundingBox(); assert.ok(box && box.height >= 44 && box.width >= 44)
      await button.focus()
      assert.equal(await button.evaluate(el => el === document.activeElement), true)
      await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab')
      assert.equal(await button.evaluate(el => el.matches(':focus-visible')), true)
      const downloadPromise = page.waitForEvent('download')
      await page.keyboard.press('Enter')
      const download = await downloadPromise
      assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), projection)
      await download.delete()
      console.log(`Design browser: ${width}px ${theme} export passed`)
      receipts.push({ width, theme, context: projection.semanticKey, overflow: false, keyboardExport: true, toolbarGeometry })
    }
    assert.deepEqual(await geometry(), initialGeometry, 'Readback and export must preserve geometry and history')
    const beforeRevision = (await inspect()).design.semanticKey
    await page.evaluate(async () => {
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
      useGraphStore.setState({ markdownDocumentText: '---\ndesign: []\n---', graphDataRevision: 101 })
    })
    await review.getByRole('alert').waitFor()
    assert.equal((await inspect()).design.status, 'invalid')
    assert.equal(await review.getByRole('button', { name: 'Export locally' }).count(), 0)
    await page.evaluate(async () => {
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
      useGraphStore.setState({ markdownDocumentText: '---\ndesign:\n  intent: Updated local review\n---', graphDataRevision: 102 })
    })
    await review.getByRole('heading', { name: 'Design token review' }).waitFor()
    assert.notEqual((await inspect()).design.semanticKey, beforeRevision)
    await page.setViewportSize({ width: 360, height: 800 })
    // Modules are now cached. No server or provider is available during these interactions.
    await context.setOffline(true)
    await panel.getByRole('button', { name: 'Open Overview', exact: true }).tap()
    await panel.getByRole('button', { name: 'Open Tokens', exact: true }).tap()
    const source = review.getByRole('button', { name: 'Inspect finding source' }).first()
    await source.tap()
    assert.equal(await page.evaluate(async () => (await import('/src/hooks/useGraphStore.ts')).useGraphStore.getState().selectedNodeId), 'design-card')
    await selectMenuOption(review.getByRole('button', { name: 'Export format' }), 'tokens-css')
    const offlineDownload = page.waitForEvent('download')
    await review.getByRole('button', { name: 'Export locally' }).tap()
    const download = await offlineDownload, css = await readFile(await download.path(), 'utf8')
    assert.match(css, /--kg-canvas-accent:/); await download.delete()
    await page.evaluate(async () => {
      const { useGraphStore } = await import('/src/hooks/useGraphStore.ts')
      useGraphStore.getState().commitDesignFramePosHistory({ label: 'Design smoke move', patch: { 'design-card': { x: 96, y: 64 } } })
    })
    assert.deepEqual((await geometry()).positions['design-card'], { x: 96, y: 64 })
    await panel.getByRole('button', { name: 'Undo', exact: true }).tap()
    assert.deepEqual((await geometry()).positions, initialGeometry.positions)
    await panel.getByRole('button', { name: 'Redo', exact: true }).tap()
    assert.deepEqual((await geometry()).positions['design-card'], { x: 96, y: 64 })
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true)
    await mkdir(output, { recursive: true })
    await page.screenshot({ path: join(output, 'design-mobile-dark.png') })
    assert.deepEqual(errors, [], 'No browser runtime errors')
    assert.deepEqual(externalRequests, [], 'Design review must make zero external requests')
    await writeFile(join(output, 'receipt.json'), JSON.stringify({ head: process.env.AG_DESIGN_EXPECTED_HEAD,
      receipts, invalidInput: true, revisionInvalidation: true, cachedOffline: true, touchSelection: true, timelineClosedThroughUi: true, undoRedo: true, reducedMotionPreferenceObserved: true, renderedMotionAssessment: 'unassessed',
      externalRequests, runtimeErrors: errors, scope: 'local candidate; no production or complete accessibility claim' }, null, 2) + '\n')
    console.log('Design browser smoke passed:', output)
  } catch (error) {
    await mkdir(output, { recursive: true }); await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
    console.error('Design browser state:', await page.locator('body').innerText().then(text => text.slice(0, 2500)).catch(() => 'unavailable'))
    throw error
  } finally { await context.close(); await browser.close() }
}

async function run() {
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Browser proof requires a clean candidate')
  const head = git('rev-parse', 'HEAD'), root = await mkdtemp(join(tmpdir(), 'design-browser-smoke-'))
  try {
    for (const [key, suffix] of Object.entries({ VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT: 'docs',
      VITE_WORKSPACE_INITIALIZATION_AGENTIC_CANVAS_OS_DOCS_ABS_ROOT: 'canvas-docs',
      VITE_AGENTIC_OS_WORKSPACE_SEEDS_READ_ABS_ROOT: 'seeds', VITE_WORKSPACE_INITIALIZATION_CHAT_LOG_ABS_ROOT: 'chat' })) {
      process.env[key] = join(root, suffix); await mkdir(process.env[key])
    }
    Object.assign(process.env, { VITE_BASE_PATH: '/', VITE_APEX_ROOT_ALIAS: '1',
      VITE_WORKSPACE_DOCS_MIRROR_STORAGE_FALLBACK_ENABLED: '0', VITE_WORKSPACE_SEED_SYNC_ENABLED: '0',
      VITE_AGENTIC_OS_GITHUB_WRITE_ENABLED: '0', VITE_AGENTIC_OS_GITHUB_WRITE_BASE_URL: '',
      VITE_AGENTIC_OS_STORAGE_BASE_URL: '', VITE_AGENTIC_OS_STORAGE_WORKSPACE_ID: '', VITE_AGENTIC_OS_STORAGE_CHAT_SESSION_TOKEN: '',
      AGENTIC_OS_SOURCE_REVISION: head, AG_DESIGN_EXPECTED_HEAD: head })
    process.chdir(canvasRoot)
    await runLocalViteBrowserSmoke({ logLabel: 'design-browser-smoke', devServerPort: '4193',
      baseUrlEnvName: 'AG_DESIGN_SMOKE_BASE_URL', verifierCommand: process.execPath, verifierArgs: [script, '--verify'],
      prepareBeforeStart: false, devServerStartMode: 'vite-runner', existingServerPolicy: 'forbid' })
    assert.equal(git('rev-parse', 'HEAD'), head)
    assert.equal(git('status', '--porcelain', '--untracked-files=all'), '')
  } finally { await rm(root, { recursive: true, force: true }) }
}
(process.argv.includes('--verify') ? verify() : run()).catch(error => { console.error(error); process.exitCode = 1 })
