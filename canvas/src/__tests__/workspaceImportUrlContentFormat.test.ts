import { createMemoryWorkspaceFs } from '@/features/workspace-fs/workspaceFsMemory'
import { importWorkspaceUrl } from '@/features/markdown-workspace/workspaceImport'
import { fetchWorkspaceUrlContent, setWorkspaceWebpageDomExportForTests } from '@/features/markdown-workspace/workspaceImport/urlContent'
import { resetWorkspaceUrlContentCacheForTests } from '@/features/markdown-workspace/workspaceImport/urlContentCache'
import { clearWebpageIframeSrcdocCaches } from '@/lib/websites/webpageIframeSrcdoc'
import { recoverInlineSlideDeckMarkdown } from '@/lib/websites/webpageInlineSlideDeck'
import { extractWorkspaceWebpageHtmlTitle } from '@/features/markdown-workspace/workspaceImport/urlContentShell'
import {
  classifyWorkspaceImportUrlContent,
  normalizeWorkspaceImportUrlContentType,
} from '@/features/markdown-workspace/workspaceImport/urlContentFormat'

type GlobalWithFetch = typeof globalThis & { fetch?: typeof fetch }

function assertFormat(
  expected: ReturnType<typeof classifyWorkspaceImportUrlContent>['format'],
  args: Parameters<typeof classifyWorkspaceImportUrlContent>[0],
): void {
  const actual = classifyWorkspaceImportUrlContent(args).format
  if (actual !== expected) throw new Error(`Expected ${expected}, got ${actual}`)
}

async function withTextResponse(args: {
  url: string
  headContentType?: string
  bodyContentType?: string
  body: string
  run: (calls: Array<{ url: string; method: string }>) => Promise<void>
}): Promise<void> {
  const g = globalThis as GlobalWithFetch
  const previousFetch = g.fetch
  const calls: Array<{ url: string; method: string }> = []
  resetWorkspaceUrlContentCacheForTests()
  g.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = input instanceof URL ? input.toString() : String(input || '')
    const method = String(init?.method || 'GET').toUpperCase()
    calls.push({ url, method })
    if (url !== args.url) return new Response('not found', { status: 404 })
    const contentType = method === 'HEAD' ? args.headContentType : args.bodyContentType
    return new Response(method === 'HEAD' ? null : args.body, {
      status: 200,
      headers: contentType ? { 'Content-Type': contentType } : undefined,
    })
  }) as typeof fetch
  try {
    await args.run(calls)
  } finally {
    g.fetch = previousFetch
    resetWorkspaceUrlContentCacheForTests()
  }
}

export function testWorkspaceImportUrlContentFormatClassifiesExplicitMimeTypes(): void {
  if (normalizeWorkspaceImportUrlContentType(' Text/CSV ; charset=utf-8 ') !== 'text/csv') {
    throw new Error('Expected MIME normalization to remove parameters and normalize case')
  }
  assertFormat('csv', { contentType: 'text/csv; charset=utf-8', text: 'name,score\nAda,10\n' })
  assertFormat('tsv', { contentType: 'text/tab-separated-values', text: 'name\tscore\nAda\t10\n' })
  assertFormat('markdown', { contentType: 'text/markdown', text: '# Notes\n' })
  assertFormat('json', { contentType: 'application/problem+json', text: '[{"name":"Ada"}]' })
  assertFormat('unknown', { contentType: 'application/json', text: 'not valid json' })
}

export function testWorkspaceImportUrlContentFormatSniffsGenericTextConservatively(): void {
  assertFormat('csv', { contentType: 'text/plain', text: 'name,score\nAda,10\nGrace,11\n' })
  assertFormat('tsv', { text: 'name\tscore\nAda\t10\n' })
  assertFormat('json', { contentType: 'text/plain', text: '[{"name":"Ada"}]' })
  assertFormat('markdown', { contentType: 'text/plain', text: '# Notes\n\nUseful content.\n' })
  assertFormat('markdown', { contentType: 'text/plain', text: '| name | score |\n| --- | --- |\n| Ada | 10 |\n' })
  assertFormat('markdown', { contentType: 'text/plain', text: 'Hello, this is one line of prose.' })
}

export async function testWorkspaceImportUrlContentFormatHtmlOverridesMisleadingMime(): Promise<void> {
  const shell = '<!doctype html><html><head><title>Sign in</title></head><body><div id="root"></div></body></html>'
  assertFormat('html', { contentType: 'text/plain', text: shell })
  assertFormat('html', { contentType: 'text/csv', text: shell })
  assertFormat('html', { contentType: 'text/plain', text: '<div id="root"></div><script src="/app.js"></script>' })
  await testWorkspaceImportWebpageSvgCleanupAndExternalSlideRecovery()
}

async function testWorkspaceImportWebpageSvgCleanupAndExternalSlideRecovery(): Promise<void> {
  const decorative = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><symbol id="icon"><path d="M0 0h1v1z"/></symbol></svg>').toString('base64')
  const meaningful = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="20" height="10"/></svg>').toString('base64')
  const decodedTitle = extractWorkspaceWebpageHtmlTitle('<title>Research &amp;amp; Development &amp;#x2014; Deck</title>')
  if (decodedTitle !== 'Research & Development — Deck') throw new Error(`Expected decoded HTML title, got ${decodedTitle}`)
  const inlineMarkdown = await recoverInlineSlideDeckMarkdown({
    html: '<title>Research &amp;amp; Development</title><script>var slides = ["<section><h1>Neutral slide</h1><p>Neutral body.</p></section>"];</script>',
    url: 'https://example.test/inline-deck',
    includeImages: true,
    fidelityLevel: 4,
  })
  if (!inlineMarkdown.startsWith('# Research & Development\n\n')) throw new Error('Expected inline slide recovery to decode the deck title')
  const prose = Array.from({ length: 20 }, (_, index) => `Paragraph ${index} explains the generic document with enough useful text to avoid shell recovery.`).join(' ')
  const articleUrl = 'https://example.test/article'
  const deckUrl = 'https://example.test/deck'
  const imageDeckUrl = 'https://example.test/image-deck'
  const mixedDeckUrl = 'https://example.test/mixed-deck'
  const scriptUrl = 'https://example.test/assets/deck.js'
  const imageScriptUrl = 'https://example.test/assets/image-deck.js'
  const mixedScriptUrl = 'https://example.test/assets/mixed-deck.js'
  const crossOriginScriptUrl = 'https://assets.example.test/deck.js'
  const articleHtml = `<!doctype html><html><head><title>Generic &amp; article</title></head><body><main><h1>Generic article</h1><img alt="SVG image" src="data:image/svg+xml;base64,${decorative}"><img alt="Architecture diagram" src="data:image/svg+xml;base64,${meaningful}"><p>${prose}</p></main></body></html>`
  const deckHtml = `<!doctype html><html><head><title>Generic &amp; deck</title></head><body><main><h1>Generic deck</h1><p>${prose}</p><p>All slides</p><p>12 slides</p><button>Previous slide</button><button>Next slide</button><p>Chapters</p></main><aside hidden><p>Keyboard &amp; controls</p><p>Hidden help sentinel</p></aside><script>window.__neutralWatermark = "Hidden script sentinel";</script><script src="/assets/deck.js"></script><script src="${crossOriginScriptUrl}"></script></body></html>`
  const imageDeckHtml = deckHtml.replace('/assets/deck.js', '/assets/image-deck.js')
  const mixedDeckHtml = deckHtml.replace('/assets/deck.js', '/assets/mixed-deck.js')
  const script = `var SLIDES = ${JSON.stringify([
    '<section><h1>First neutral slide</h1><p>First slide body with detailed content.</p><img src="/assets/first.svg" alt="First visual"></section>',
    '<section><h1>Second neutral slide</h1><p>Second slide body with useful details.</p></section>',
    '<section><h1>Third neutral slide</h1><p>Third slide body with useful details.</p><img src="/assets/third.svg" alt="Third visual"></section>',
  ])};`
  const imageScript = 'var SLIDES = ["First image slide", "Second image slide", "Third image slide"]; function srcFor(i) { return "assets/slides/slide-" + pad(i + 1) + ".jpg"; } function pad(n) { return (n < 10) ? "0" : "" + n; }'
  const mixedSlides = [
    '<section><h1>Mixed first slide</h1><p>First slide keeps its meaningful visual.</p><img src="/assets/first.svg" alt="First visual"></section>',
    `<section><h1>Mixed second slide</h1><p>Second slide drops its decorative sprite.</p><img alt="SVG image" src="data:image/svg+xml;base64,${decorative}"></section>`,
    '<section><h1>Mixed third slide</h1><p>Third slide uses its recovered raster.</p></section>',
  ]
  const mixedScript = `var SLIDES = ${JSON.stringify(mixedSlides)}; function srcFor(i) { return "assets/slides/slide-" + pad(i + 1) + ".jpg"; } function pad(n) { return (n < 10) ? "0" : "" + n; }`
  const proxiedScriptPath = `/__webpage_asset_path/${encodeURIComponent(new URL(scriptUrl).origin)}/assets/deck.js`
  const proxiedImageScriptPath = `/__webpage_asset_path/${encodeURIComponent(new URL(imageScriptUrl).origin)}/assets/image-deck.js`
  const proxiedMixedScriptPath = `/__webpage_asset_path/${encodeURIComponent(new URL(mixedScriptUrl).origin)}/assets/mixed-deck.js`
  const g = globalThis as GlobalWithFetch
  const previousFetch = g.fetch
  const calls: string[] = []
  resetWorkspaceUrlContentCacheForTests()
  clearWebpageIframeSrcdocCaches()
  g.fetch = (async (input: unknown, init?: RequestInit) => {
    const requestUrl = input instanceof URL ? input.toString() : String(input || '')
    const method = String(init?.method || 'GET').toUpperCase()
    calls.push(`${method} ${requestUrl}`)
    if ((requestUrl === articleUrl || requestUrl === deckUrl) && method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'Content-Type': 'text/html' } })
    }
    const proxy = new URL(requestUrl, 'https://example.test')
    if (proxy.pathname === '/__webpage_proxy') {
      const target = proxy.searchParams.get('url') || ''
      const source = target === deckUrl ? deckHtml : target === imageDeckUrl ? imageDeckHtml : target === mixedDeckUrl ? mixedDeckHtml : articleHtml
      const allow = proxy.searchParams.get('agentic_os_script_policy') === 'allow'
      const html = allow
        ? source.replace('src="/assets/deck.js"', `src="${proxiedScriptPath}"`).replace('src="/assets/image-deck.js"', `src="${proxiedImageScriptPath}"`).replace('src="/assets/mixed-deck.js"', `src="${proxiedMixedScriptPath}"`)
        : source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } })
    }
    if (proxy.pathname === '/__fetch_remote') {
      const target = proxy.searchParams.get('url') || ''
      if (target === scriptUrl) return new Response(script, { status: 200, headers: { 'Content-Type': 'application/javascript' } })
      if (target === imageScriptUrl) return new Response(imageScript, { status: 200, headers: { 'Content-Type': 'application/javascript' } })
      if (target === mixedScriptUrl) return new Response(mixedScript, { status: 200, headers: { 'Content-Type': 'application/javascript' } })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  setWorkspaceWebpageDomExportForTests(async () => null)
  try {
    const article = await fetchWorkspaceUrlContent(articleUrl, { mode: 'import', viewHint: 'markdown', canvas2dRenderer: 'dashboard' })
    if (article.title !== 'Generic & article') throw new Error(`Expected decoded imported title, got ${article.title}`)
    if (article.text.includes(decorative)) throw new Error('Expected decorative symbol SVG payload to be removed')
    if (!article.text.includes(meaningful)) throw new Error('Expected meaningful SVG payload to be preserved')
    const deck = await fetchWorkspaceUrlContent(deckUrl, { mode: 'import', viewHint: 'markdown', canvas2dRenderer: 'dashboard' })
    if (deck.title !== 'Generic & deck') throw new Error('Expected decoded external deck title')
    if (!deck.text.includes('# Generic & deck\n\n') || deck.text.includes('&amp;') || deck.text.includes(' amp;')) {
      throw new Error('Expected recovered deck heading to preserve the decoded ampersand')
    }
    if (!deck.text.includes('First slide body with detailed content.') || !deck.text.includes('Third slide body with useful details.')) {
      throw new Error('Expected rich slide body recovery')
    }
    if (!deck.text.includes('![First visual](https://example.test/assets/first.svg)') || !deck.text.includes('![Third visual](https://example.test/assets/third.svg)')) {
      throw new Error('Expected rich slide image recovery')
    }
    if (/Keyboard\s*&\s*controls|Hidden help sentinel|Hidden script sentinel/.test(deck.text)) {
      throw new Error('Expected hidden keyboard/help and script artifacts to stay out of recovered slides')
    }
    const imageDeck = await fetchWorkspaceUrlContent(imageDeckUrl, { mode: 'import', viewHint: 'markdown', canvas2dRenderer: 'dashboard' })
    const slideImages = imageDeck.text.match(/!\[[^\]]*\]\(https:\/\/example\.test\/assets\/slides\/slide-\d{2}\.jpg\)/g) || []
    if (!imageDeck.text.includes('First image slide') || !imageDeck.text.includes('Third image slide') || slideImages.length !== 3) {
      throw new Error('Expected one statically resolved image for every image-backed slide')
    }
    const mixedDeck = await fetchWorkspaceUrlContent(mixedDeckUrl, { mode: 'import', viewHint: 'markdown', canvas2dRenderer: 'dashboard' })
    const firstSection = mixedDeck.text.match(/^## Slide 1:[\s\S]*?(?=^## Slide 2:)/m)?.[0] || ''
    const mixedImages = mixedDeck.text.match(/!\[[^\]]*\]\(https:\/\/example\.test\/assets\/slides\/slide-\d{2}\.jpg\)/g) || []
    if (!firstSection.includes('![First visual](https://example.test/assets/first.svg)') || firstSection.includes('slide-01.jpg')) {
      throw new Error('Expected an existing meaningful slide image to remain authoritative')
    }
    if (!mixedDeck.text.includes('slide-02.jpg') || !mixedDeck.text.includes('slide-03.jpg') || mixedImages.length !== 2) {
      throw new Error('Expected one existing image not to suppress raster recovery for other slides')
    }
    if (mixedDeck.text.includes(decorative)) throw new Error('Expected decorative SVG cleanup before per-slide raster recovery')
    if (!calls.some(call => call.includes('agentic_os_script_policy=allow'))) throw new Error('Expected static source recovery with scripts allowed')
    if (calls.some(call => call.includes(crossOriginScriptUrl))) throw new Error('Expected cross-origin scripts to remain untouched')
    for (const expectedScript of [scriptUrl, imageScriptUrl, mixedScriptUrl]) {
      const scriptFetches = calls.filter(call => {
        const requestUrl = new URL(call.replace(/^\w+\s+/, ''), 'https://example.test')
        return requestUrl.pathname === '/__fetch_remote' && requestUrl.searchParams.get('url') === expectedScript
      })
      if (scriptFetches.length !== 1) throw new Error(`Expected one bounded same-origin fetch for ${expectedScript}`)
    }
  } finally {
    setWorkspaceWebpageDomExportForTests(null)
    g.fetch = previousFetch
    resetWorkspaceUrlContentCacheForTests()
    clearWebpageIframeSrcdocCaches()
  }
}

export async function testWorkspaceImportExtensionlessCsvUsesExistingConversionArtifacts(): Promise<void> {
  const url = 'https://example.test/source?fixture=explicit-csv'
  await withTextResponse({
    url,
    headContentType: 'text/csv; charset=utf-8',
    bodyContentType: 'text/csv; charset=utf-8',
    body: 'name,score\nAda,10\nGrace,11\n',
    run: async calls => {
      const result = await importWorkspaceUrl({ fs: createMemoryWorkspaceFs(), urlRaw: url, parentPath: '/' })
      if (!result.createdPaths.includes('/source.csv')) throw new Error(`Expected source.csv, got ${result.createdPaths.join(', ')}`)
      const preview = result.jsonSourceDocuments?.find(item => item.path === '/source.csv')?.text || ''
      const parsed = JSON.parse(preview || '{}') as { rows?: Array<Record<string, string>> }
      if (parsed.rows?.[1]?.name !== 'Grace') throw new Error(`Expected existing CSV-to-JSON preview, got ${preview}`)
      if (calls.length !== 2 || calls[0]?.method !== 'HEAD' || calls[1]?.method !== 'GET') {
        throw new Error(`Expected bounded HEAD then GET, got ${JSON.stringify(calls)}`)
      }
    },
  })
}

export async function testWorkspaceImportExtensionlessPlainTextCsvIsDetectedFromBody(): Promise<void> {
  const url = 'https://example.test/source?fixture=plain-csv'
  await withTextResponse({
    url,
    headContentType: 'text/plain',
    bodyContentType: 'text/plain; charset=utf-8',
    body: 'name,score\nAda,10\n',
    run: async () => {
      const fetched = await fetchWorkspaceUrlContent(url, { mode: 'import' })
      if (fetched.name !== 'source.csv' || fetched.sourceMimeHint !== 'text/csv') {
        throw new Error(`Expected content-sniffed CSV identity, got ${JSON.stringify(fetched)}`)
      }
    },
  })
}

export async function testWorkspaceImportExtensionlessJsonUsesExistingConversionArtifacts(): Promise<void> {
  const url = 'https://example.test/source?fixture=json'
  await withTextResponse({
    url,
    headContentType: 'application/json',
    bodyContentType: 'application/json; charset=utf-8',
    body: '[{"name":"Ada","calc":"=1+1"}]',
    run: async () => {
      const fs = createMemoryWorkspaceFs()
      const result = await importWorkspaceUrl({ fs, urlRaw: url, parentPath: '/' })
      if (!result.createdPaths.includes('/source.json') || !result.createdPaths.includes('/source.csv')) {
        throw new Error(`Expected source JSON and derived CSV, got ${result.createdPaths.join(', ')}`)
      }
      const csv = String(await fs.readFileText('/source.csv') || '')
      if (!csv.includes("Ada,'=1+1")) throw new Error(`Expected formula-safe derived CSV, got ${csv}`)
    },
  })
}

export async function testWorkspaceImportExtensionlessMarkdownPreservesMarkdown(): Promise<void> {
  const url = 'https://example.test/source?fixture=markdown'
  const markdown = '# Public notes\n\n- one\n- two\n'
  await withTextResponse({
    url,
    headContentType: 'text/plain',
    bodyContentType: 'text/plain; charset=utf-8',
    body: markdown,
    run: async () => {
      const fs = createMemoryWorkspaceFs()
      const result = await importWorkspaceUrl({ fs, urlRaw: url, parentPath: '/' })
      if (!result.createdPaths.includes('/source.md')) {
        throw new Error(`Expected persisted source.md, got ${result.createdPaths.join(', ')}`)
      }
      const persisted = String(await fs.readFileText('/source.md') || '')
      if (persisted !== markdown) {
        throw new Error(`Expected preserved Markdown text, got ${JSON.stringify(persisted)}`)
      }
    },
  })
}

export async function testWorkspaceImportExtensionlessProbeKeepsProxyTransportForBody(): Promise<void> {
  const url = 'https://example.test/source?fixture=proxy-csv'
  const proxyUrl = `/__fetch_remote?url=${encodeURIComponent(url)}`
  const g = globalThis as GlobalWithFetch
  const previousFetch = g.fetch
  const calls: Array<{ url: string; method: string }> = []
  resetWorkspaceUrlContentCacheForTests()
  g.fetch = (async (input: unknown, init?: RequestInit) => {
    const requestUrl = input instanceof URL ? input.toString() : String(input || '')
    const method = String(init?.method || 'GET').toUpperCase()
    calls.push({ url: requestUrl, method })
    if (requestUrl === url && method === 'HEAD') throw new Error('cross-origin transport unavailable')
    if (requestUrl === proxyUrl) {
      return new Response(method === 'HEAD' ? null : 'name,score\nAda,10\n', {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
      })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  try {
    const fetched = await fetchWorkspaceUrlContent(url, { mode: 'import' })
    if (fetched.name !== 'source.csv') throw new Error(`Expected proxied source.csv, got ${fetched.name}`)
    const expected = [
      { url, method: 'HEAD' },
      { url: proxyUrl, method: 'HEAD' },
      { url: proxyUrl, method: 'GET' },
    ]
    if (JSON.stringify(calls) !== JSON.stringify(expected)) {
      throw new Error(`Expected direct HEAD then proxy HEAD and GET, got ${JSON.stringify(calls)}`)
    }
  } finally {
    g.fetch = previousFetch
    resetWorkspaceUrlContentCacheForTests()
  }
}

export async function testWorkspaceImportExtensionlessHtmlAuthShellRejectsWithoutPersistence(): Promise<void> {
  const url = 'https://example.test/source?fixture=auth-shell'
  const g = globalThis as GlobalWithFetch
  const previousFetch = g.fetch
  const fs = createMemoryWorkspaceFs()
  resetWorkspaceUrlContentCacheForTests()
  g.fetch = (async (input: unknown, init?: RequestInit) => {
    const requestUrl = input instanceof URL ? input.toString() : String(input || '')
    const method = String(init?.method || 'GET').toUpperCase()
    if (requestUrl === url && method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Type': 'text/html' } })
    if (requestUrl === url || requestUrl.startsWith('/__webpage_proxy?')) throw new Error('Readable body unavailable')
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  setWorkspaceWebpageDomExportForTests(async () => null)
  try {
    const rejected = await importWorkspaceUrl({ fs, urlRaw: url })
      .then(() => false, error => String((error as { message?: unknown })?.message || error).includes('authentication or loading shell'))
    if (!rejected) throw new Error('Expected the default Import URL flow to reject the HTML authentication shell')
    const persistedFiles = (await fs.listEntries()).filter(entry => entry.kind === 'file')
    if (persistedFiles.length !== 0) throw new Error(`Expected authentication rejection to persist zero files, got ${persistedFiles.map(entry => entry.path).join(', ')}`)
  } finally {
    setWorkspaceWebpageDomExportForTests(null)
    g.fetch = previousFetch
    resetWorkspaceUrlContentCacheForTests()
  }
}

export async function testWorkspaceImportExtensionlessHtmlErrorShellRejectsWithoutPersistence(): Promise<void> {
  const url = 'https://example.test/source?fixture=error-shell'
  const shellHtml = [
    '<!doctype html>',
    '<html>',
    '<head><title>Sorry, something went wrong.</title></head>',
    '<body>',
    '<main>',
    '<h1>Sorry, something went wrong.</h1>',
    '<p>We&apos;re working on getting this fixed as soon as we can.</p>',
    '<a href="/back">Go back</a>',
    '<a href="/help">Help</a>',
    '</main>',
    '</body>',
    '</html>',
  ].join('')
  const g = globalThis as GlobalWithFetch
  const previousFetch = g.fetch
  const fs = createMemoryWorkspaceFs()
  resetWorkspaceUrlContentCacheForTests()
  g.fetch = (async (input: unknown, init?: RequestInit) => {
    const requestUrl = input instanceof URL ? input.toString() : String(input || '')
    const method = String(init?.method || 'GET').toUpperCase()
    if (requestUrl === url && method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Type': 'text/html' } })
    if (requestUrl.startsWith('/__webpage_proxy?')) {
      return new Response(shellHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    }
    if (requestUrl === url) return new Response(shellHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  setWorkspaceWebpageDomExportForTests(async () => null)
  try {
    const rejected = await importWorkspaceUrl({ fs, urlRaw: url })
      .then(() => false, error => String((error as { message?: unknown })?.message || error).includes('Use copied page'))
    if (!rejected) throw new Error('Expected the default Import URL flow to reject a generic rendered error shell')
    const persistedFiles = (await fs.listEntries()).filter(entry => entry.kind === 'file')
    if (persistedFiles.length !== 0) throw new Error(`Expected error-shell rejection to persist zero files, got ${persistedFiles.map(entry => entry.path).join(', ')}`)
  } finally {
    setWorkspaceWebpageDomExportForTests(null)
    g.fetch = previousFetch
    resetWorkspaceUrlContentCacheForTests()
  }
}
