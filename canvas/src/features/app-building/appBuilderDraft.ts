import yaml from 'js-yaml'
import {
  APP_BUILDER_MAX_MODULES, APP_BUILDER_MAX_OUTPUT_BYTES, appSlugFromTitle, appTitleFromBrief,
  AppBuilderRequestError, appBuilderRequestKey, assertAppBuilderRequestActive, digestText, toAppBuilderFailure, utf8ByteLength,
  type AppBuilderDraft, type AppBuilderDraftFile, type AppBuilderInputSnapshot, type AppBuilderRequestContext,
  type AppBuilderRequestResult,
} from './appBuilderTypes'

function uniqueSteps(markdown: string): string[] {
  const candidates: string[] = []
  const source = String(markdown || '').slice(0, 32_768)
  try {
    const parsed = yaml.load(source)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const root = parsed as Record<string, unknown>
      const flow = root.flow && typeof root.flow === 'object' && !Array.isArray(root.flow)
        ? root.flow as Record<string, unknown> : root
      if (Array.isArray(flow.nodes)) {
        const labels: string[] = []
        for (const node of flow.nodes.slice(0, 32)) {
          if (!node || typeof node !== 'object' || Array.isArray(node)) continue
          const label = (node as Record<string, unknown>).label
          const value = label && typeof label === 'object' && !Array.isArray(label)
            ? (label as Record<string, unknown>).value : label
          if (typeof value === 'string') labels.push(value)
        }
        if (labels.length) return normalizeSteps(labels)
      }
    }
  } catch { /* Markdown and Mermaid inputs are parsed by the bounded text paths below. */ }
  for (const match of source.matchAll(/"label"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    try { candidates.push(JSON.parse(`"${match[1]}"`)) } catch { /* malformed labels are ignored */ }
  }
  for (const match of source.matchAll(/"label"\s*:\s*\{[^}]{0,240}?"value"\s*:\s*"((?:\\.|[^"\\])*)"/g)) {
    try { candidates.push(JSON.parse(`"${match[1]}"`)) } catch { /* malformed labels are ignored */ }
  }
  const mermaidLines = source.split(/\r?\n/).filter(line => /(?:-->|---|==>|-.+->)/.test(line))
  for (const line of mermaidLines) {
    const labels = [...line.matchAll(/[\w.-]+\s*(?:\[([^\]]+)\]|\(([^)]+)\)|\{([^}]+)\})/g)]
    for (const match of labels) candidates.push(match[1] || match[2] || match[3] || '')
  }
  for (const line of source.split(/\r?\n/)) {
    const text = line.trim().replace(/^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/, '')
    if (/^(?:---|flow:|nodes:|edges:|title:|graph\s|flowchart\s)/i.test(text)) continue
    if (/^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+)/.test(line.trim())) candidates.push(text.replace(/\s+\{#.*$/, ''))
  }
  return normalizeSteps(candidates)
}

function normalizeSteps(candidates: string[]): string[] {
  const seen = new Set<string>()
  return candidates.map(value => String(value || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 96))
    .filter(value => value.length > 1 && !seen.has(value.toLowerCase()) && Boolean(seen.add(value.toLowerCase())))
    .slice(0, 10)
}

function sourceExcerpt(value: string): string {
  const text = String(value || '').replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '').replace(/<[^>]*>/g, ' ')
  return text.split(/\r?\n/).map(line => line.replace(/^\s*#{1,6}\s*/, '').trim()).find(line => line.length > 24)?.slice(0, 240) || ''
}

function jsonForHtml(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

function renderIndexHtml(args: { title: string; brief: string; steps: string[]; sourceUrl: string; sourceExcerpt: string }): string {
  const data = jsonForHtml(args)
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#123b35">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'self'; frame-src 'none'; worker-src 'self'; manifest-src 'self'">
  <link rel="manifest" href="./manifest.webmanifest">
  <link rel="icon" href="./icon.svg" type="image/svg+xml">
  <title>Local app</title>
  <style>
    :root{color-scheme:light;--ink:#17342f;--muted:#57706a;--paper:#f4f8f5;--accent:#176b58;--line:#d8e5de;font:16px/1.5 system-ui,-apple-system,sans-serif}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink)}main{width:min(100% - 32px,720px);margin:0 auto;padding:32px 0 48px}header{padding:24px;border-radius:22px;background:#123b35;color:white}h1{margin:0 0 8px;font-size:clamp(1.65rem,7vw,2.5rem);line-height:1.1}header p{margin:0;color:#d8ebe3}h2{margin:28px 0 12px;font-size:1.15rem}.brief,.source{color:var(--muted)}ol{display:grid;gap:10px;padding:0;list-style:none}li{margin:0}button{width:100%;min-height:48px;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:white;color:var(--ink);text-align:left;font:inherit;cursor:pointer}button[aria-pressed="true"]{border-color:var(--accent);background:#e5f3ec}footer{margin-top:24px;border-top:1px solid var(--line);padding-top:14px;font-size:.8rem;color:var(--muted)}
  </style>
</head>
<body>
  <main>
    <header><h1 data-title>Local app</h1><p>Private by default · works without an account</p></header>
    <h2>Your brief</h2><p class="brief" data-brief></p>
    <h2>App flow</h2><ol data-steps></ol>
    <p class="source" data-source hidden></p>
    <footer>Saved as a self-contained local app. No provider calls or third-party scripts.</footer>
  </main>
  <script id="app-data" type="application/json">${data}</script>
  <script>
    (()=>{const data=JSON.parse(document.getElementById('app-data').textContent||'{}');document.title=data.title||'Local app';document.querySelector('[data-title]').textContent=data.title||'Local app';document.querySelector('[data-brief]').textContent=data.brief||'';const list=document.querySelector('[data-steps]');for(const step of data.steps||[]){const item=document.createElement('li');const button=document.createElement('button');button.type='button';button.setAttribute('aria-pressed','false');button.textContent=step;button.addEventListener('click',()=>button.setAttribute('aria-pressed',button.getAttribute('aria-pressed')==='true'?'false':'true'));item.append(button);list.append(item)}const source=document.querySelector('[data-source]');if(data.sourceUrl){source.hidden=false;source.textContent='Source page: '+data.sourceUrl+(data.sourceExcerpt?' · '+data.sourceExcerpt:'')}if(window.self===window.top&&location.protocol!=='file:'&&'serviceWorker'in navigator){navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>{})}})();
  </script>
</body>
</html>
`
}

async function buildAppBuilderDraftUnchecked(input: AppBuilderInputSnapshot, context: AppBuilderRequestContext | undefined, requestKey: string): Promise<AppBuilderDraft> {
  assertAppBuilderRequestActive(context)
  const title = appTitleFromBrief(input.brief)
  const steps = uniqueSteps(input.diagramText)
  if (steps.length < 2) throw new AppBuilderRequestError('input-invalid', 'The accepted Canvas map needs at least two readable steps before drafting.')
  const sourceUrl = input.sourceRef?.sourceUrl || ''
  const sourceSummary = input.sourceText ? sourceExcerpt(input.sourceText) : ''
  const slug = appSlugFromTitle(title)
  const manifest = {
    name: title,
    short_name: title.slice(0, 24),
    start_url: './',
    display: 'standalone',
    background_color: '#f4f8f5',
    theme_color: '#123b35',
    icons: [{ src: './icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  }
  const icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#123b35"/><path d="M124 256h264M256 124v264" stroke="#c7ead8" stroke-width="38" stroke-linecap="round"/></svg>\n'
  const filesText: Array<{ path: string; text: string }> = [
    { path: 'index.html', text: renderIndexHtml({ title, brief: input.brief, steps, sourceUrl, sourceExcerpt: sourceSummary }) },
    { path: 'manifest.webmanifest', text: `${JSON.stringify(manifest, null, 2)}\n` },
    { path: 'sw.js', text: `const CACHE='${slug}-${input.diagramRef.digest.slice(0, 8)}';self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(['./','./manifest.webmanifest','./icon.svg']))));self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==self.location.origin)return;event.respondWith(caches.match(event.request).then(hit=>hit||caches.match('./')))});\n` },
    { path: 'icon.svg', text: icon },
  ]
  if (filesText.length > APP_BUILDER_MAX_MODULES) throw new AppBuilderRequestError('operation-failed', 'Draft exceeded its eight-module ceiling.')
  const moduleBytes = filesText.reduce((sum, file) => sum + utf8ByteLength(file.text), 0)
  if (moduleBytes > APP_BUILDER_MAX_OUTPUT_BYTES) throw new AppBuilderRequestError('operation-failed', `Draft is ${moduleBytes.toLocaleString()} bytes; the ${APP_BUILDER_MAX_OUTPUT_BYTES.toLocaleString()} byte cap blocks it.`)
  const files: AppBuilderDraftFile[] = []
  for (const file of filesText) {
    assertAppBuilderRequestActive(context)
    files.push({ ...file, digest: await digestText(file.text) })
  }
  const sources: AppBuilderDraft['sources'] = [
    { kind: 'diagram', workspacePath: input.diagramRef.workspacePath, digest: input.diagramRef.digest, ...(input.diagramRef.groupId ? { groupId: input.diagramRef.groupId } : {}) },
    ...(input.sourceRef ? [{ kind: 'page' as const, ...input.sourceRef }] : []),
  ]
  const sourceManifest = {
    schema: 'agentic-graph/app-builder-source-manifest/v1',
    app: { title, slug, requestKey },
    generatedFiles: files.map(file => ({ path: file.path, digest: file.digest, bytes: utf8ByteLength(file.text) })),
    sources: sources.map(source => ({
      kind: source.kind,
      workspacePath: source.workspacePath,
      digest: source.digest,
      ...(source.groupId ? { groupId: source.groupId } : {}),
      ...(source.sourceUrl ? { url: source.sourceUrl } : {}),
      ...(source.fetchedAt ? { fetchedAt: source.fetchedAt } : {}),
    })),
  }
  const sourceManifestText = `${JSON.stringify(sourceManifest, null, 2)}\n`
  const bytes = moduleBytes + utf8ByteLength(sourceManifestText)
  if (bytes > APP_BUILDER_MAX_OUTPUT_BYTES) throw new AppBuilderRequestError('operation-failed', `Draft and source manifest total ${bytes.toLocaleString()} bytes; the ${APP_BUILDER_MAX_OUTPUT_BYTES.toLocaleString()} byte cap blocks it.`)
  assertAppBuilderRequestActive(context)
  files.push({ path: 'source-manifest.json', text: sourceManifestText, digest: await digestText(sourceManifestText) })
  assertAppBuilderRequestActive(context)
  const digest = await digestText(files.map(file => `${file.path}\0${file.digest}`).join('\n'))
  assertAppBuilderRequestActive(context)
  return {
    title, slug, digest, requestKey, lifecycleState: 'prepared', bytes, moduleCount: filesText.length,
    digests: files.map(file => file.digest),
    sources,
    checks: ['input-digests-verified', 'provider-calls-zero', 'module-cap-passed', 'output-byte-cap-passed', 'static-offline-pwa'],
    inputs: { diagramRef: input.diagramRef, sourceRef: input.sourceRef }, files,
  }
}

export async function buildAppBuilderDraft(
  input: AppBuilderInputSnapshot,
  context?: AppBuilderRequestContext,
): Promise<AppBuilderRequestResult<AppBuilderDraft>> {
  let requestKey: string | undefined
  try {
    assertAppBuilderRequestActive(context)
    requestKey = await appBuilderRequestKey(input)
    assertAppBuilderRequestActive(context)
    return { ok: true, value: await buildAppBuilderDraftUnchecked(input, context, requestKey) }
  } catch (error) {
    return { ok: false, failure: toAppBuilderFailure(error, requestKey) }
  }
}
