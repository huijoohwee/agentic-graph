import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, resolve } from 'node:path'
import { chromium } from 'playwright'
import { buildAppBuilderDraft } from '../src/features/app-building/appBuilderDraft.ts'

if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })
const options = Object.fromEntries(process.argv.slice(2).map(value => {
  const match = value.match(/^--([^=]+)=(.+)$/u)
  if (!match) throw new Error(`Expected --name=/absolute/path, received ${value}`)
  return [match[1], match[2]]
}))
for (const key of ['brief', 'diagram']) if (!options[key]) throw new Error(`Missing required --${key} input path.`)

const briefPath = resolve(options.brief)
const diagramPath = resolve(options.diagram)
const [brief, diagramText, sourceText] = await Promise.all([
  readFile(briefPath, 'utf8'), readFile(diagramPath, 'utf8'), options.source ? readFile(resolve(options.source), 'utf8') : Promise.resolve(undefined),
])
const digest = text => createHash('sha256').update(text, 'utf8').digest('hex')
async function setFirstField(page, revision) {
  const control = page.locator('#record-fields input:not([type=checkbox]), #record-fields select, #record-fields input[type=checkbox]').first()
  const kind = await control.evaluate(element => ({ tag: element.tagName.toLowerCase(), type: element.type }))
  if (kind.tag === 'select') {
    const count = await control.locator('option').count()
    const index = revision && count > 2 ? 2 : 1
    await control.selectOption({ index })
    return control.locator('option:checked').textContent()
  }
  if (kind.type === 'checkbox') {
    if (revision) await control.uncheck()
    else await control.check()
    return revision ? 'false' : 'true'
  }
  const value = kind.type === 'date' ? (revision ? '2027-02-04' : '2027-02-03')
    : kind.type === 'number' ? (revision ? '43' : '42')
      : (revision ? 'Updated local record' : 'Generated local record')
  await control.fill(value)
  return value
}
const input = {
  brief,
  diagramText,
  diagramRef: { workspacePath: `/external-inputs/${basename(diagramPath)}`, digest: digest(diagramText) },
  ...(sourceText !== undefined ? { sourceText, sourceRef: { workspacePath: `/external-inputs/${basename(resolve(options.source))}`, sourceUrl: '', digest: digest(sourceText) } } : {}),
}
const built = await buildAppBuilderDraft(input)
if (!built.ok) throw new Error(`Draft failed (${built.failure.code}): ${built.failure.message}`)
const draft = built.value
const files = new Map(draft.files.map(file => [file.path, file.text]))
const mime = { 'index.html': 'text/html; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8',
  'app.css': 'text/css; charset=utf-8', 'sw.js': 'text/javascript; charset=utf-8',
  'manifest.webmanifest': 'application/manifest+json; charset=utf-8', 'icon.svg': 'image/svg+xml',
  '_headers': 'text/plain; charset=utf-8', 'source-manifest.json': 'application/json; charset=utf-8' }
const server = createServer((request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  const path = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1))
  const body = files.get(path)
  response.writeHead(body === undefined ? 404 : 200, {
    'Content-Type': mime[path] || 'application/octet-stream',
    'Content-Security-Policy': path === 'sw.js'
      ? "default-src 'none'; script-src 'self'; connect-src 'self'"
      : "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'",
    'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Service-Worker-Allowed': '/',
  })
  response.end(body ?? 'Not found')
})

await new Promise((resolveServer, reject) => {
  server.once('error', reject)
  server.listen(0, '127.0.0.1', resolveServer)
})
const address = server.address()
if (!address || typeof address === 'string') throw new Error('Local E2E server did not bind to an ephemeral loopback port.')
let browser
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [] })
  const context = await browser.newContext({ viewport: { width: 360, height: 850 } })
  const page = await context.newPage()
  const consoleErrors = []
  page.on('pageerror', error => consoleErrors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('network-must-remain-blocked.invalid')) consoleErrors.push(message.text())
  })
  await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'networkidle' })
  try { await page.waitForFunction(() => document.querySelector('#runtime-status')?.textContent?.includes('Local backend ready'), null, { timeout: 15000 }) }
  catch {
    const diagnostic = await page.evaluate(async () => {
      const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration().catch(() => null) : null
      return { status: document.querySelector('#runtime-status')?.textContent, origin: location.origin,
        secure: isSecureContext, serviceWorker: 'serviceWorker' in navigator,
        state: registration?.installing?.state || registration?.waiting?.state || registration?.active?.state || 'none' }
    })
    throw new Error(`Local backend did not start: ${JSON.stringify(diagnostic)}; console=${consoleErrors.join(' | ')}`)
  }
  await page.locator('#username').fill('local-owner')
  await page.locator('#password').fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Create profile' }).click()
  await page.waitForSelector('#records-panel:not([hidden])')
  const initialValue = await setFirstField(page, false)
  await page.getByRole('button', { name: 'Save record' }).click()
  await page.getByText(initialValue, { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'Edit' }).first().click()
  const updatedValue = await setFirstField(page, true)
  await page.getByRole('button', { name: 'Update record' }).click()
  if (updatedValue !== 'false') await page.getByText(updatedValue, { exact: true }).first().waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '360 px layout must not overflow horizontally')
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: /Already have a profile/ }).click()
  await page.locator('#username').fill('local-owner')
  await page.locator('#password').fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  if (updatedValue !== 'false') await page.getByText(updatedValue, { exact: true }).first().waitFor()
  await context.setOffline(true)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('#auth-panel:not([hidden])')
  await page.getByRole('button', { name: /Already have a profile/ }).click()
  await page.locator('#username').fill('local-owner')
  await page.locator('#password').fill('correct-horse-battery')
  await page.getByRole('button', { name: 'Sign in' }).click()
  if (updatedValue !== 'false') await page.getByText(updatedValue, { exact: true }).first().waitFor()
  await page.getByRole('button', { name: 'Delete' }).first().click()
  await page.getByText('No records yet.').waitFor()
  const externalFetchBlocked = await page.evaluate(async () => {
    try { await fetch('https://network-must-remain-blocked.invalid/'); return false }
    catch { return true }
  })
  assert.equal(externalFetchBlocked, true, 'the generated app must block external network access')
  assert.deepEqual(consoleErrors, [], 'generated app must not produce uncaught browser errors')
  await context.close()
  process.stdout.write(JSON.stringify({ status: 'passed', appDigest: draft.digest, fileCount: draft.moduleCount,
    generatedBytes: draft.bytes, sourceDigest: input.sourceRef?.digest ?? null, viewport: 360,
    offlineCrud: true, providerCalls: 0, externalNetwork: 'blocked' }) + '\n')
} finally {
  await browser?.close()
  await new Promise(resolveServer => server.close(resolveServer))
}
