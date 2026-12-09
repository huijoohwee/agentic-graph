import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { readExpectedPromptPresets, readReviewedGatewayPromptPresets, verifyHomePromptCatalog } from '../production-prompt-catalog.mjs'

const fixturePresets = length => Array.from({ length }, (_, index) => ({
  id: `fixture-${index}`, label: `Fixture preset ${index}`,
}))

test('the production proof uses the Canvas Gateway pin with its authoring starters', async () => {
  const gatewayPresets = await readReviewedGatewayPromptPresets()
  const authoringPresets = gatewayPresets.filter(preset => preset.authoring_starter === true)
  assert.ok(authoringPresets.length > 0, 'the Canvas pin must supply the authoring starters')
  const expected = readExpectedPromptPresets(gatewayPresets)
  for (const { id, label } of authoringPresets) assert.deepEqual(expected.find(preset => preset.id === id), { id, label })
})

test('production catalog proof exercises the shared semantic menu and rejects incomplete or corrupted choices', async t => {
  const source = fixturePresets(12)
  const demoSource = `---\nschema: agentic-graph-prompt-preset-demos/v1\ndemo_only: true\ndemos:\n  - id: fixture-demo\n    title: Fixture demo\n    demo_only_prompt: Example only\n---\n`
  const expected = readExpectedPromptPresets(source, demoSource)
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const bundle = await build({ bundle: true, write: false, minify: true, platform: 'browser',
    tsconfig: root + 'canvas/tsconfig.json', define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { SemanticSelect } from './canvas/src/lib/ui/SemanticSelect';
      const presets = ${JSON.stringify(expected)};
      createRoot(document.querySelector('main')).render(
        <fieldset data-kg-live-canvas-hero-prompt-presets="true">
          <SemanticSelect aria-label="Prompt preset" value={presets[0].id}
            onValueChange={() => { document.body.dataset.unexpectedSelection = 'true' }}>
            {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </SemanticSelect>
        </fieldset>);
    ` } })
  assert.ok(bundle.outputFiles[0].contents.length < 500_000, 'isolated component bundle must stay below 500 kB')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    // The shared select uses Web Crypto for its trigger/menu identity, as on Production HTTPS.
    const url = 'https://catalog.test/'
    await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><main></main></body></html>' }))
    await page.goto(url)
    assert.ok(await page.evaluate(() => window.isSecureContext))
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await t.test('actual portal menu passes although its trigger has no native options', async () => {
      assert.equal(await page.locator('option').count(), 0, 'reproduce the retired native-select assumption')
      await verifyHomePromptCatalog(page, source, demoSource)
      assert.equal(await page.locator('body').getAttribute('data-unexpected-selection'), null)
      assert.equal(await page.getByRole('button', { name: 'Prompt preset', exact: true }).getAttribute('aria-expanded'), 'false')
    })
    for (const mutation of ['missing', 'duplicate', 'label', 'disabled', 'checked', 'hidden']) {
      await t.test(`rejects ${mutation} choices without changing selection`, async () => {
        // Corrupt only rendered fixture DOM when React mounts the real portal.
        await page.evaluate(kind => {
          const observer = new MutationObserver(() => {
            const menu = document.querySelector('menu[role="menu"]')
            const option = [...(menu?.querySelectorAll('[role="menuitemradio"]') ?? [])].at(-1)
            if (!option) return
            observer.disconnect()
            if (kind === 'missing') option.remove()
            if (kind === 'duplicate') option.parentElement.append(option.cloneNode(true))
            if (kind === 'label') option.setAttribute('aria-label', 'incorrect fixture label')
            if (kind === 'disabled') option.disabled = true
            if (kind === 'checked') option.setAttribute('aria-checked', 'true')
            if (kind === 'hidden') option.style.display = 'none'
          })
          observer.observe(document.body, { childList: true, subtree: true })
        }, mutation)
        await assert.rejects(verifyHomePromptCatalog(page, source, demoSource),
          /every reviewed prompt preset|preset choices must be visible/)
        assert.equal(await page.locator('body').getAttribute('data-unexpected-selection'), null)
      })
    }
    await t.test('source authority errors remain fail closed', async () => {
      await page.getByRole('group').evaluate(fieldset => {
        const alert = document.createElement('p'); alert.setAttribute('role', 'alert')
        alert.textContent = 'Catalog source unavailable'; fieldset.append(alert)
      })
      await assert.rejects(verifyHomePromptCatalog(page, source, demoSource), /source-authority alert|Home prompt catalog failed/)
    })
  } finally { await browser.close() }
})

test('expected catalog rejects absent and undersized shared identities while keeping shared ownership', () => {
  assert.throws(() => readExpectedPromptPresets(null), /complete preset inventory/)
  assert.throws(() => readExpectedPromptPresets(fixturePresets(10)), /complete preset inventory/)
  const duplicates = Array.from({ length: 11 }, () => ({ id: 'duplicate', label: 'Duplicate' }))
  assert.throws(() => readExpectedPromptPresets(duplicates), /unique/)
  const catalog = fixturePresets(11)
  const duplicateDemo = `---\nschema: agentic-graph-prompt-preset-demos/v1\ndemo_only: true\ndemos:\n  - id: fixture-0\n    title: Conflicting demo\n    demo_only_prompt: Example only\n---\n`
  assert.deepEqual(readExpectedPromptPresets(catalog, duplicateDemo), catalog,
    'a Graph-local preview must not create a second shared preset choice')
})
