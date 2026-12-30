import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import * as esbuild from 'esbuild'
import { compile } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import postcss from 'postcss'
import { deriveDesignRuntimeProfile } from '../../grph-shared/src/ui/fontStacks.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const basePrefix = 'node_modules/@agentic-base/views-react'
const designSystemPrefix = 'node_modules/agentic-design-system'
const baseCssExport = createRequire(path.join(root, 'canvas/package.json')).resolve('@agentic-base/views-react/browser.css')
const basePackageRoot = path.resolve(path.dirname(baseCssExport), '../../..')
const installedBase = path.relative(root, basePackageRoot)
assert(installedBase && !installedBase.startsWith('..') && !path.isAbsolute(installedBase), 'Base dependency must be installed inside this checkout')
const designSystemEntry = fileURLToPath(import.meta.resolve('agentic-design-system/react/panels'))
const designSystemPackageRoot = path.resolve(path.dirname(designSystemEntry), '../../..')
const installedDesignSystem = path.relative(root, designSystemPackageRoot)
assert(installedDesignSystem && !installedDesignSystem.startsWith('..') && !path.isAbsolute(installedDesignSystem), 'Design System dependency must be installed inside this checkout')
const sourcePath = file => file.startsWith(basePrefix + '/')
  ? path.join(basePackageRoot, file.slice(basePrefix.length + 1))
  : file.startsWith(designSystemPrefix + '/')
    ? path.join(designSystemPackageRoot, file.slice(designSystemPrefix.length + 1))
    : path.resolve(root, file)
const startedAt = Date.now()
const entry = 'canvas/src/features/markdown/ui/dataViewBrowserAdapter.tsx'
const MAX_BYTES = 500000
const MAX_INPUTS = 192, MAX_INPUT_BYTES = 2000000, MAX_TOTAL_INPUT_BYTES = 8000000
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const relative = file => path.relative(root, path.resolve(root, file)).split(path.sep).join('/')
  .replace(/^canvas\/node_modules\/@agentic-base\//, 'node_modules/@agentic-base/')
  .replace(/^canvas\/node_modules\/agentic-design-system\//, 'node_modules/agentic-design-system/')
const browserExports = ['mountDataView', 'mountSequenceGuide', 'mountSequenceGuideContent']
const [outOption, outDir, baseOption, ...extra] = process.argv.slice(2)
assert(outOption === '--out-dir' && path.isAbsolute(outDir ?? '') && !extra.length, 'Expected --out-dir <absolute external directory> [--base-module=./<file>.js]')
const output = path.resolve(outDir)
// A page that also ships Base's own artifact can let this one import React and Base's view from it, instead of carrying
// second copies. Without the option the artifact stands alone.
const baseModule = baseOption === undefined ? null : /^--base-module=(\.\/[a-z][a-z0-9-]*\.js)$/.exec(baseOption)?.[1]
assert(baseModule !== undefined, 'Expected the Base artifact as --base-module=./<file>.js')
const useBaseModule = { name: 'base-module', setup(plugin) {
  const namespace = 'base-module'
  plugin.onResolve({ filter: /^@agentic-base\/views-react\/browser$/ }, () => ({ path: baseModule, external: true }))
  plugin.onResolve({ filter: /^(?:react|react-dom|react-dom\/client|react\/jsx-runtime|base:react)$/ }, ({ path }) => ({ path, namespace }))
  plugin.onResolve({ filter: /^\./, namespace }, ({ path }) => ({ path, external: true }))
  plugin.onLoad({ filter: /.*/, namespace }, ({ path }) => ({ contents: path === 'base:react'
    ? `export { reactRuntime } from ${JSON.stringify(baseModule)}` : `module.exports = require('base:react').reactRuntime[${JSON.stringify(path)}]` }))
} }
const outputRelative = path.relative(root, output)
assert(outputRelative.startsWith('..' + path.sep) || path.isAbsolute(outputRelative), 'Build output must be outside the source checkout')

const inputs = new Set([entry, 'canvas/scripts/build-data-view-adapter.mjs', 'package.json', 'package-lock.json', 'canvas/package.json', 'grph-shared/package.json'])
const read = async file => { inputs.add(relative(file)); return fs.readFile(sourcePath(file), 'utf8') }
const options = { absWorkingDir: root, bundle: true, write: false, metafile: true,
  preserveSymlinks: true, alias: { '@': path.join(root, 'canvas/src'), 'grph-shared': path.join(root, 'grph-shared/src') },
  loader: { '.css': 'empty' },
  logLevel: 'silent' }
const collect = result => {
  const retained = new Set(Object.values(result.metafile.outputs).flatMap(output =>
    Object.entries(output.inputs).filter(([, details]) => details.bytesInOutput > 0).map(([file]) => file)))
  for (const file of retained) if (!file.startsWith('<') && !file.startsWith('base-module:')) {
    const label = relative(file)
    assert(!label.startsWith('../') && !path.isAbsolute(label), `Build input escapes checkout: ${label}`)
    inputs.add(label)
  }
}
const javascript = await esbuild.build({ ...options, ...(baseModule ? { plugins: [useBaseModule] } : {}), entryPoints: [entry], format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, legalComments: 'inline', define: { 'process.env.NODE_ENV': '"production"' } })
collect(javascript)
assert.equal(javascript.outputFiles.length, 1, 'Adapter must emit one JavaScript file')
assert(Object.values(javascript.metafile.outputs).every(output => output.imports.every(row => row.kind === 'import-statement' && row.path === baseModule)),
  'Adapter must not import anything except the selected Base artifact')
assert(browserExports.every(name => Object.values(javascript.metafile.outputs).some(output => output.exports.includes(name))), 'Native browser export missing')
const forbidden = [...inputs].filter(file => file.startsWith('canvas/src/') && /(?:\/hooks\/|useGraphStore|useSequenceDocument|\/(?:stores?|storage|three|mermaid|rich-media)\/)/.test(file))
assert.equal(forbidden.length, 0, `Portable views imported application runtime: ${forbidden.join(', ')}`)

// Exact central projection, shared by the application and portable ShadowRoot view.
const pin = JSON.parse(await read('grph-shared/src/ui/graph-profile.pin.json'))
const generated = await read('canvas/src/styles/kgTokens.generated.css')
assert.equal(pin.profile.owner, 'github.com/huijoohwee/agentic-design-system')
assert.equal(pin.profile.projectionSha256, `sha256:${sha256(generated)}`, 'Central Graph projection drift')
assert.equal(pin.profile.sourceSha256, `sha256:${sha256(await read('grph-shared/src/ui/graph-profile.json'))}`, 'Central Graph profile drift')
const runtimeProjection = await read('grph-shared/src/ui/design-runtime-profile.json')
const sharedUiPin = JSON.parse(await read('canvas/src/styles/shared-ui-profile.pin.json'))
assert.equal(sharedUiPin.profile.owner, pin.profile.owner, 'One central profile owner is required')
const sharedSource = await read('grph-shared/src/ui/shared-ui-profile.json')
assert.equal(sharedUiPin.profile.sourceSha256, `sha256:${sha256(sharedSource)}`, 'Shared typography source pin drift')
const sourceProfiles = await Promise.all(['graph', 'shared-ui'].map(async id => JSON.parse(await read(`grph-shared/src/ui/${id}-profile.json`))))
assert.equal(runtimeProjection, JSON.stringify(deriveDesignRuntimeProfile(sourceProfiles)) + '\n', 'Runtime data must derive exactly from the central profiles; run node scripts/derive-design-runtime-profile.mjs')
assert.equal(pin.profile.runtimeSha256, `sha256:${sha256(runtimeProjection)}`, 'Runtime projection pin drift')
const preserveAtRules = (rule, projected) => {
  for (let parent = rule.parent; parent?.type === 'atrule'; parent = parent.parent) projected = parent.clone({ nodes: [projected] })
  return projected.toString()
}
const tokenRules = postcss.parse(generated)
tokenRules.walkRules(rule => {
  rule.selector += ', ' + rule.selector.replace(/:root((?:\[[^\]]+\])*)/g, (_, attributes) => attributes ? `:host(${attributes})` : ':host')
})
const indexCss = postcss.parse(await read('canvas/src/index.css'))
const responsiveCss = postcss.parse(await read('canvas/src/styles/responsive-toolbar.css'))
const baseTokenMapping = `:host {
  --agentic-base-text: var(--kg-text-primary);
  --agentic-base-surface: var(--kg-panel-bg);
  --agentic-base-border: var(--kg-border);
  --agentic-base-muted: var(--kg-text-secondary);
  --agentic-base-header: var(--kg-panel-bg);
  --agentic-base-selected: color-mix(in srgb, var(--kg-accent) 12%, var(--kg-panel-bg));
  --agentic-base-hover: color-mix(in srgb, var(--kg-accent) 7%, var(--kg-panel-bg));
  --agentic-base-focus: var(--kg-accent);
}`
const tokens = [tokenRules.toString(), baseTokenMapping].join('\n')

// Token-only sheet is safe for host applications. Layout/reset utilities stay in the ShadowRoot sheet.
const tokenCss = (await esbuild.transform(tokens, { loader: 'css', minify: true, legalComments: 'inline' })).code
const shadowScope = text => text.replace(/:root((?:\[[^\]]+\])*)/g, (_, attributes) => attributes ? `:host(${attributes})` : ':host')
const nativeStyles = []
for (const file of ['shared-borders.css', 'application-typography.css']) {
  nativeStyles.push(shadowScope(await read('canvas/src/styles/' + file)).replace(/\bbody\s*\{/g, ':host {'))
}
nativeStyles.push(shadowScope(await read('node_modules/@agentic-base/views-react/packages/views-react/dist/browser-data-view.css')))
// Base's browser CSS already includes the shared UI roles.
const iconLibrary = JSON.parse(await read(`${designSystemPrefix}/site/icons.json`))
const designSystemManifest = JSON.parse(await read(`${designSystemPrefix}/package.json`))
assert.equal(designSystemManifest.name, 'agentic-design-system')
assert.equal(iconLibrary.owner, 'github.com/huijoohwee/agentic-design-system')
assert.equal(iconLibrary.panelControls?.restore?.label, 'Restore panel')
const consumerPackage = JSON.parse(await read('canvas/package.json'))
const lockfile = JSON.parse(await read('package-lock.json'))
const designSystemDependency = consumerPackage.dependencies?.['agentic-design-system']
const lockedDesignSystem = lockfile.packages?.[installedDesignSystem]?.resolved
const designSystemOwner = 'huijoohwee/agentic-design-system'
const archivePrefix = `https://codeload.github.com/${designSystemOwner}/tar.gz/`
const gitPrefix = `github:${designSystemOwner}#`
const revision = designSystemDependency?.slice(-40)
assert.match(revision ?? '', /^[a-f0-9]{40}$/)
const ownerArchive = archivePrefix + revision
const ownerGit = gitPrefix + revision
const lockedPackage = lockfile.packages?.[installedDesignSystem]
assert(designSystemDependency === ownerArchive || designSystemDependency === ownerGit, 'Design System must name the exact owner and revision')
assert.equal(lockfile.packages?.canvas?.dependencies?.['agentic-design-system'], designSystemDependency)
const acceptableResolution = designSystemDependency === ownerArchive
  ? lockedDesignSystem === ownerArchive && /^sha512-[A-Za-z0-9+/]{86}==$/.test(lockedPackage?.integrity ?? '')
  : ['git+ssh://git@github.com/', 'git+https://github.com/'].some(prefix =>
    lockedDesignSystem === `${prefix}${designSystemOwner}.git#${revision}`)
assert(acceptableResolution, 'Artifact must consume the exact locked Design System source')
const designSystemProfile = await read(`${designSystemPrefix}/site/vendor/shared-ui-profile.css`)
const baseProfile = await read('node_modules/@agentic-base/views-react/packages/views-react/src/browser/shared-ui-profile.css')
assert.equal(designSystemProfile, baseProfile, 'Base data-view projection must match its pinned Design System source')
assert.equal(baseProfile, await read('canvas/src/styles/shared-ui-profile.css'), 'Base and Graph must use one shared UI projection')
for (const role of ['.agentic-panel-section', '.agentic-panel-section-header', '.agentic-panel-section-body']) {
  assert(baseProfile.includes(`${role} {`), `Central panel layout owner missing: ${role}`)
}
// The Base browser bundle already embeds the shared profile and collection layout.
const panelIndex = postcss.parse(await read(`${designSystemPrefix}/site/panels.css`))
const panelSheets = new Set()
for (const node of panelIndex.nodes.filter(node => node.type !== 'comment')) {
  const file = node.type === 'atrule' && node.name === 'import' && /^"\.\/((?:vendor\/)?[a-z-]+\.css)"$/.exec(node.params)?.[1]
  assert(file && !panelSheets.has(file), 'Expected unique local stylesheets in the native panel entry')
  panelSheets.add(file)
  if (file !== 'vendor/shared-ui-profile.css' && file !== 'collection-layout.css') {
    const stylesheet = postcss.parse(await read(`${designSystemPrefix}/site/${file}`))
    for (const rule of stylesheet.nodes.filter(rule => rule.type === 'atrule' && rule.name === 'import')) {
      assert(rule.params === '"./toolbar.css"' && file !== 'toolbar.css' && panelSheets.has('toolbar.css'),
        'Panel stylesheet imports must refer to the previously included owner toolbar')
      rule.remove()
    }
    nativeStyles.push(shadowScope(stylesheet.toString()))
  }
}
assert.equal([...panelSheets][0], 'vendor/shared-ui-profile.css', 'Base must provide the first sheet in the native panel cascade')
nativeStyles.push(shadowScope(await read(`${designSystemPrefix}/site/hover.css`)))
// Preserve exact owner declarations and at-rules; exclude unrelated selectors from shared rules.
const projectRules = (source, accepts, required) => {
  const rules = [], selected = new Set()
  source.walkRules(rule => {
    const selectors = rule.selectors.filter(accepts)
    if (!selectors.length) return
    selectors.forEach(selector => selected.add(selector))
    rules.push(preserveAtRules(rule, rule.clone({ selector: selectors.join(', ') })))
  })
  assert(required.every(selector => selected.has(selector)), `Native CSS owner missing: ${required.filter(selector => !selected.has(selector)).join(', ')}`)
  return rules
}
const frameSelectors = ['.kg-responsive-element-row', '.kg-icon-button', '.kg-default-glyph']
nativeStyles.push(...projectRules(responsiveCss,
  selector => frameSelectors.some(base => selector === base || selector.startsWith(base + ' ')), frameSelectors))
const shellSelectors = ['.App-toolbar__btn']
nativeStyles.push(...projectRules(indexCss, selector => shellSelectors.includes(selector), shellSelectors))
nativeStyles.push(...projectRules(postcss.parse(await read('canvas/src/features/sequence/SequenceFlow.css')),
  selector => selector === '.sequence-flow' || selector === '.sequence-flow select' || /^\.sequence-inspector(?:\s|$)/.test(selector),
  ['.sequence-flow', '.sequence-inspector ol', '.sequence-inspector li button']))
const theme = (await read('canvas/src/styles/tailwind-theme.css'))
  .replace(/^@source[^\n]*\n/gm, '')
  .replace('@custom-variant dark (&:where(.dark, .dark *));', '@custom-variant dark (&:where(:host([data-theme="dark"]), :host([data-theme="dark"]) *));')
const compiler = await compile(`@import "tailwindcss/theme.css";\n@import "tailwindcss/preflight.css";\n${theme}\n${tokens}\n${nativeStyles.join('\n')}\n@tailwind utilities;`, {
  base: root, onDependency: file => inputs.add(relative(file)),
})
assert.equal(compiler.sources.length, 0, 'Adapter CSS must not scan unrelated application sources')
const scanInputs = [...inputs].filter(file => !file.startsWith('node_modules/') && /\.(?:tsx?|jsx?)$/.test(file)
  && file !== 'canvas/scripts/build-data-view-adapter.mjs')
const scanner = new Scanner({ sources: [] })
const candidates = scanner.scanFiles(await Promise.all(scanInputs.map(async file => ({ content: await read(file), extension: path.extname(file).slice(1) })))).sort()
const css = (await esbuild.transform(compiler.build(candidates), { loader: 'css', minify: true, legalComments: 'inline' })).code
assert(!/@import\b|url\(\s*['"]?(?:https?:|\/\/)/i.test(css), 'Adapter CSS must be self-contained and offline')
const declaredTokens = new Set([...css.matchAll(/(--(?:kg|sequence|panel)-[a-z0-9-]+):/g)].map(match => match[1]))
const requiredTokens = new Set([...css.matchAll(/var\((--(?:kg|sequence|panel)-[a-z0-9-]+)\)/g)].map(match => match[1]))
assert([...requiredTokens].every(token => declaredTokens.has(token)), `Adapter CSS has unresolved native token references: ${[...requiredTokens].filter(token => !declaredTokens.has(token)).join(', ')}`)

// Include complete installed license notices in the artifacts instead of references to absent files.
const schedulerInput = [...inputs].find(file => /node_modules\/scheduler\/index\.js$/.test(file))
assert.equal(Boolean(schedulerInput), !baseModule, 'React DOM belongs in this artifact only when it stands alone')
const runtimePackages = { ...(baseModule ? {} : { react: 'node_modules/react', 'react-dom': 'node_modules/react-dom', scheduler: path.posix.dirname(schedulerInput) }),
  'lucide-react': 'node_modules/lucide-react' }
const licenses = []
let runtimeNotices = ''
for (const [name, directory] of Object.entries(runtimePackages)) {
  runtimeNotices += `/*! ${name}\n${(await read(directory + '/LICENSE')).replaceAll('*/', '* /')}\n*/\n`
  licenses.push({ package: name, path: directory + '/LICENSE', license: name === 'lucide-react' ? 'ISC AND MIT' : 'MIT' })
}
const tailwindNotice = `/*! tailwindcss\n${(await read('node_modules/tailwindcss/LICENSE')).replaceAll('*/', '* /')}\n*/\n`
licenses.push({ package: 'tailwindcss', path: 'node_modules/tailwindcss/LICENSE', license: 'MIT' })
const files = { 'graph-data-view.js': Buffer.from(runtimeNotices + javascript.outputFiles[0].text),
  'graph-data-view.css': Buffer.from(tailwindNotice + css), 'graph-ui-tokens.css': Buffer.from(tokenCss) }
for (const [name, bytes] of Object.entries(files)) assert(bytes.length > 0 && bytes.length < MAX_BYTES, `${name} exceeds the <500 kB chunk bound`)
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const sourceDirty = Boolean(execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root, encoding: 'utf8' }).trim())
const dependencies = {}
for (const name of ['esbuild', 'tailwindcss', '@tailwindcss/node', '@tailwindcss/oxide', 'postcss', 'react', 'react-dom', ...(baseModule ? [] : ['scheduler']), 'lucide-react', '@agentic-base/views-react', 'agentic-design-system']) {
  const directory = runtimePackages[name] || (name === '@agentic-base/views-react' ? 'node_modules/@agentic-base/views-react' : 'node_modules/' + name)
  dependencies[name] = JSON.parse(await read(directory + '/package.json')).version
}
const records = await Promise.all([...inputs].sort().map(async file => {
  assert(!file.startsWith('../') && !path.isAbsolute(file), `Input path escapes checkout: ${file}`)
  const source = sourcePath(file), before = await fs.stat(source)
  const bytes = await fs.readFile(source), after = await fs.stat(source)
  assert(bytes.length > 0 && bytes.length <= MAX_INPUT_BYTES, `Native input exceeds its byte bound: ${file}`)
  assert(before.mtimeMs <= startedAt && before.mtimeMs === after.mtimeMs && before.size === after.size, `Input changed during build; retry: ${file}`)
  return { path: file, bytes: bytes.length, sha256: sha256(bytes) }
}))
const totalInputBytes = records.reduce((total, row) => total + row.bytes, 0)
assert(records.length <= MAX_INPUTS && totalInputBytes <= MAX_TOTAL_INPUT_BYTES,
  `Native input inventory exceeds its bound: ${records.length}/${MAX_INPUTS} files, ${totalInputBytes}/${MAX_TOTAL_INPUT_BYTES} bytes`)
const manifest = { schema: 'agentic-graph/data-view-artifact/v1', sourceRevision, sourceDirty, entry,
  browserExport: 'mountDataView', browserExports, ...(baseModule ? { baseModule } : {}), cssScope: 'shadow-root', hostTokens: 'graph-ui-tokens.css', dependencies, licenses,
  inputDigest: sha256(JSON.stringify(records)), inputs: records,
  outputs: Object.entries(files).map(([file, bytes]) => ({ path: file, bytes: bytes.length, sha256: sha256(bytes) })),
}
const prettyManifest = JSON.stringify(manifest, null, 2)
const nestedInputs = JSON.stringify(manifest.inputs, null, 2).split('\n').map((line, index) => index ? '  ' + line : line).join('\n')
const compactInputs = '[\n' + manifest.inputs.map(record => '    ' + JSON.stringify(record)).join(',\n') + '\n  ]'
assert(prettyManifest.includes(nestedInputs), 'Manifest input records could not be compacted')
const manifestText = prettyManifest.replace(nestedInputs, compactInputs)
assert(manifestText.split('\n').length <= 600, 'Manifest exceeds the 600-line source budget')
const manifestBytes = Buffer.from(manifestText + '\n')
assert(manifestBytes.length < MAX_BYTES, 'Manifest exceeds the <500 kB chunk bound')
await fs.mkdir(output, { recursive: true })
const realOutput = await fs.realpath(output), realRoot = await fs.realpath(root)
assert(!realOutput.startsWith(realRoot + path.sep) && realOutput !== realRoot, 'Output symlink resolves inside source checkout')
for (const [name, bytes] of Object.entries({ ...files, 'graph-data-view.manifest.json': manifestBytes })) {
  const destination = path.join(output, name), temporary = destination + '.tmp-' + process.pid
  try { await fs.writeFile(temporary, bytes, { flag: 'wx' }); await fs.rename(temporary, destination) }
  finally { await fs.rm(temporary, { force: true }) }
}
process.stdout.write(JSON.stringify({ output, sourceRevision, sourceDirty, inputDigest: manifest.inputDigest, outputs: manifest.outputs }) + '\n')
