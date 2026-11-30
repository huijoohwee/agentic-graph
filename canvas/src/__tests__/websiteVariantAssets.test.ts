import { createMemoryWorkspaceFs } from '@/features/workspace-fs/workspaceFsMemory'
import { importContentDigest, setWorkspaceEntrySource } from '@/features/workspace-fs/sourceIndex'
import { persistImportedWebpageUrlArtifact } from '@/features/markdown-workspace/workspaceImport/webpageUrlExport'
import { materializeWebsiteDocumentAssets } from '@/features/markdown-workspace/workspaceImport/websiteAssetBundle'
import { reconcileEquivalentWebpageArtifacts } from '@/features/markdown-workspace/workspaceImport/webpageVariantReconciliation'
import { readWebpageIdentity, upsertWebpageIdentity, webpageImageSourceDigest } from '@/features/markdown-workspace/workspaceImport/webpageIdentity'
import { withDurableBrowserStorage } from './helpers/durable-browser-storage'

const sourceUrl = 'https://example.invalid/library/article'
const imageUrl = 'https://example.invalid/library/slide.png'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')
const document = (url: string, body: string) => `---\nkgWebpageUrl: "${url}"\n---\n${body}\n`

const restoreGlobal = (key: 'window' | 'location' | 'document', descriptor?: PropertyDescriptor) => {
  if (descriptor) Object.defineProperty(globalThis, key, { configurable: true, ...descriptor })
  else Reflect.deleteProperty(globalThis, key)
}

export async function testWebsiteVariantsUseCurrentContentIdentity(): Promise<void> {
  const remote = document(sourceUrl, `# Article\n\nRemote body.\n\n![Slide](${imageUrl})`)
  const digest = await webpageImageSourceDigest(imageUrl)
  const localized = document(sourceUrl, `# Article\n\nRemote body.\n\n![Slide](./assets/slide-${digest}.png)`)
  const remoteIdentity = await readWebpageIdentity(remote)
  const localizedIdentity = await readWebpageIdentity(localized)
  if (remoteIdentity.pageSha256 !== localizedIdentity.pageSha256) throw new Error('Expected localized raster identity to remain equivalent')
  const changed = await readWebpageIdentity(document(sourceUrl, `# Article\n\nDifferent body.\n\n![Slide](${imageUrl})`))
  if (changed.pageSha256 === remoteIdentity.pageSha256) throw new Error('Expected meaningful body edits to change page identity')
  const stamped = upsertWebpageIdentity(remote, remoteIdentity)
  const edited = await readWebpageIdentity(stamped + '\nOwner edit.\n')
  if (edited.pageSha256 === remoteIdentity.pageSha256) throw new Error('Expected stale frontmatter identity not to survive owner edits')
  const dataA = await readWebpageIdentity(document(sourceUrl, `![A](data:image/png;base64,${'A'.repeat(80)})`))
  const dataB = await readWebpageIdentity(document(sourceUrl, `![A](data:image/png;base64,${'A'.repeat(79)}B)`))
  if (dataA.pageSha256 === dataB.pageSha256) throw new Error('Expected complete data-image bytes to participate in identity')

  const store = createMemoryWorkspaceFs()
  const first = await persistImportedWebpageUrlArtifact({ fs: store, url: sourceUrl, importedName: 'Article.md', importedText: remote, mirrorToHost: false })
  const alias = await persistImportedWebpageUrlArtifact({ fs: store, url: `${sourceUrl}?view=full`, importedName: 'Article.md', importedText: remote, mirrorToHost: false })
  if (!first || alias?.exportMarkdownPath !== first.exportMarkdownPath) throw new Error('Expected equivalent query aliases to reuse one canonical document')
  const distinct = await persistImportedWebpageUrlArtifact({ fs: store, url: `${sourceUrl}?view=full`, importedName: 'Article.md', importedText: document(`${sourceUrl}?view=full`, 'Different query body.'), mirrorToHost: false })
  if (!distinct || distinct.exportMarkdownPath === first.exportMarkdownPath) throw new Error('Expected distinct query content to retain a separate document')
}

export async function testWebsiteVariantReconciliationPreservesEditedConflicts(): Promise<void> {
  const store = createMemoryWorkspaceFs()
  const canonicalPath = '/websites/example.invalid/library/article.md'
  const duplicatePath = '/websites/example.invalid/library/article--variant.md'
  const canonical = document(sourceUrl, '# Article\n\nSame body.')
  const duplicate = document(`${sourceUrl}?view=full`, '# Article\n\nSame body.')
  await store.createFile({ parentPath: '/websites/example.invalid/library', name: 'article.md', text: canonical })
  await store.createFile({ parentPath: '/websites/example.invalid/library', name: 'article--variant.md', text: duplicate })
  setWorkspaceEntrySource(duplicatePath, { kind: 'url', url: `${sourceUrl}?view=full`, importState: {
    identity: `url:${sourceUrl}?view=full`, outputDigest: await importContentDigest(duplicate), checkedAt: 1, status: 'imported',
  } }, { persist: 'sync' })
  const removed = await reconcileEquivalentWebpageArtifacts({ fs: store, keepPath: canonicalPath, mirrorToHost: false })
  if (!removed.includes(duplicatePath) || await store.readFileText(duplicatePath) !== null) throw new Error('Expected receipt-backed equivalent duplicate cleanup')

  const edited = duplicate + '\nOwner edit.\n'
  await store.createFile({ parentPath: '/websites/example.invalid/library', name: 'article--variant.md', text: duplicate })
  setWorkspaceEntrySource(duplicatePath, { kind: 'url', url: `${sourceUrl}?view=full`, importState: {
    identity: `url:${sourceUrl}?view=full`, outputDigest: await importContentDigest(duplicate), checkedAt: 2, status: 'imported',
  } }, { persist: 'sync' })
  await store.writeFileText(duplicatePath, edited, { expectedText: duplicate })
  const preserved = await reconcileEquivalentWebpageArtifacts({ fs: store, keepPath: canonicalPath, mirrorToHost: false })
  if (preserved.includes(duplicatePath) || await store.readFileText(duplicatePath) !== edited) throw new Error('Expected edited conflicting variants to be preserved')
  setWorkspaceEntrySource(duplicatePath, null, { persist: 'sync' })
}

export async function testWebsiteAssetsReuseHostRasterAndOcr(): Promise<void> {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousFetch = globalThis.fetch
  const requests: string[] = []
  const digest = await webpageImageSourceDigest(imageUrl)
  const assetName = `slide-${digest}.png`
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hostname: 'localhost' }, setTimeout, clearTimeout } })
  globalThis.fetch = async input => {
    const request = String(input)
    requests.push(request)
    if (request.startsWith('/__codebase_asset?path=')) {
      const rel = decodeURIComponent(request.slice(request.indexOf('=') + 1))
      if (rel.endsWith(assetName.replace('.png', '.ocr.txt'))) return new Response('Saved host OCR', { status: 200, headers: { 'Content-Type': 'text/plain' } })
      if (rel.endsWith(assetName)) return new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } })
      return new Response(null, { status: 404 })
    }
    throw new Error(`Unexpected remote fetch: ${request}`)
  }
  try {
    await withDurableBrowserStorage(async () => {
      const result = await materializeWebsiteDocumentAssets({
        fs: createMemoryWorkspaceFs(), documentPath: '/websites/example.invalid/library/article.md',
        text: document(sourceUrl, `![Slide](${imageUrl})`), mirrorToHost: false,
      })
      if (result.localizedImages !== 1 || result.failedImages !== 0) throw new Error('Expected the saved host raster to be reused')
      if (!result.text.includes(`./assets/${assetName}`) || !result.text.includes('Saved host OCR')) throw new Error('Expected a relative local image and reused OCR text')
      if (requests.some(request => request.includes('__fetch_remote') || request.includes('__agentic_os_fs_write'))) throw new Error('Expected no remote or host writes during host-first reuse')
    })
  } finally {
    globalThis.fetch = previousFetch
    restoreGlobal('window', previousWindow)
  }
}

export async function testWebsiteAssetCreateOnlyRacePreservesHostBytes(): Promise<void> {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const previousFetch = globalThis.fetch
  const previousDocsRoot = process.env.VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT
  const digest = await webpageImageSourceDigest(imageUrl)
  const assetName = `slide-${digest}.png`
  let hostReads = 0
  let writeBody: Record<string, unknown> | null = null
  process.env.VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT = '/tmp/website-variant-assets/docs'
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hostname: 'localhost', href: 'http://localhost:5173/' }, setTimeout, clearTimeout } })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: 'http://localhost:5173/', origin: 'http://localhost:5173' } })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { visibilityState: 'visible' } })
  globalThis.fetch = async (input, init) => {
    const request = String(input)
    if (request === '/__agentic_os_fs_write') {
      writeBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
      return new Response(JSON.stringify({ ok: false, error: 'already exists' }), { status: 409 })
    }
    if (request.startsWith('/__codebase_asset?path=')) {
      const rel = decodeURIComponent(request.slice(request.indexOf('=') + 1))
      if (rel.endsWith('.ocr.txt')) return new Response('Saved host OCR', { status: 200, headers: { 'Content-Type': 'text/plain' } })
      if (rel.endsWith(assetName)) {
        hostReads += 1
        return hostReads === 1 ? new Response(null, { status: 404 }) : new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } })
      }
      return new Response(null, { status: 404 })
    }
    if (request.startsWith('/__fetch_remote?url=')) return new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } })
    throw new Error(`Unexpected fetch: ${request}`)
  }
  try {
    await withDurableBrowserStorage(async () => {
      const result = await materializeWebsiteDocumentAssets({
        fs: createMemoryWorkspaceFs(), documentPath: '/websites/example.invalid/library/article.md',
        text: document(sourceUrl, `![Slide](${imageUrl})`), mirrorToHost: true,
      })
      if (result.failedImages !== 0 || hostReads !== 2) throw new Error('Expected a lost create-only race to re-read and prefer host bytes')
      if (writeBody?.expectedAbsent !== true || !String(writeBody.workspacePath).endsWith(assetName)) throw new Error('Expected an exact create-only website raster write')
    })
  } finally {
    globalThis.fetch = previousFetch
    restoreGlobal('window', previousWindow)
    restoreGlobal('location', previousLocation)
    restoreGlobal('document', previousDocument)
    if (previousDocsRoot === undefined) delete process.env.VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT
    else process.env.VITE_WORKSPACE_INITIALIZATION_DOCS_ABS_ROOT = previousDocsRoot
  }
}

export async function testWebsiteAssetsReuseDexieRasterAndOcr(): Promise<void> {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousFetch = globalThis.fetch
  const digest = await webpageImageSourceDigest(imageUrl)
  const assetName = `slide-${digest}.png`
  const assetPath = `/websites/example.invalid/library/assets/${assetName}`
  const ocrPath = assetPath.replace('.png', '.ocr.txt')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hostname: 'localhost' }, setTimeout, clearTimeout } })
  globalThis.fetch = async input => String(input).startsWith('/__codebase_asset?path=')
    ? new Response(null, { status: 404 })
    : (() => { throw new Error(`Unexpected remote fetch: ${String(input)}`) })()
  try {
    await withDurableBrowserStorage(async () => {
      const { writeLocalMediaFiles } = await import('@/lib/storage/localMediaFileStore')
      await writeLocalMediaFiles([
        { id: `website:${assetPath}`, keys: [assetPath, assetName, `website:${assetPath}`], blob: new Blob([png], { type: 'image/png' }), name: assetName, relativePath: assetPath, lastModified: 1 },
        { id: `website:${ocrPath}`, keys: [ocrPath, ocrPath.split('/').pop()!, `website:${ocrPath}`], blob: new Blob(['Saved Dexie OCR'], { type: 'text/plain' }), name: ocrPath.split('/').pop()!, relativePath: ocrPath, lastModified: 1 },
      ])
      const result = await materializeWebsiteDocumentAssets({
        fs: createMemoryWorkspaceFs(), documentPath: '/websites/example.invalid/library/article.md',
        text: document(sourceUrl, `![Slide](${imageUrl})`), mirrorToHost: false,
      })
      if (result.localizedImages !== 1 || result.failedImages !== 0 || !result.text.includes('Saved Dexie OCR')) {
        throw new Error('Expected saved Dexie raster and OCR bytes to be reused')
      }
    })
  } finally {
    globalThis.fetch = previousFetch
    restoreGlobal('window', previousWindow)
  }
}

export async function testWebsiteAssetsRejectInvalidReusedRaster(): Promise<void> {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const previousFetch = globalThis.fetch
  const digest = await webpageImageSourceDigest(imageUrl)
  const assetPath = `/websites/example.invalid/library/assets/slide-${digest}.png`
  let remoteReads = 0
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { hostname: 'localhost' }, setTimeout, clearTimeout } })
  globalThis.fetch = async input => {
    const request = String(input)
    if (request.startsWith('/__codebase_asset?path=')) return new Response('not an image', { status: 200, headers: { 'Content-Type': 'image/png' } })
    remoteReads += 1
    throw new Error(`Unexpected remote fetch: ${request}`)
  }
  try {
    const result = await materializeWebsiteDocumentAssets({
      fs: createMemoryWorkspaceFs(), documentPath: '/websites/example.invalid/library/article.md',
      text: document(sourceUrl, `![Slide](./assets/slide-${digest}.png)`), mirrorToHost: false,
    })
    if (result.localizedImages !== 0 || result.failedImages < 1 || remoteReads !== 0) {
      throw new Error('Expected invalid saved raster bytes to fail without a remote replacement')
    }
  } finally {
    globalThis.fetch = previousFetch
    restoreGlobal('window', previousWindow)
  }
}
