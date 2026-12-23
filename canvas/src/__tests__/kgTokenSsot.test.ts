import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { buildUiTypographyCss } from 'grph-shared/ui/typography'
import { createHash } from 'node:crypto'

import { AG_TOKEN_DEFS, extractKgCssVarsFromCssText } from '@/lib/ui/tokens-ssot'

const readUtf8 = (absPath: string): string => {
  return fs.readFileSync(absPath, { encoding: 'utf8' })
}

export const testKgTokenSsotIndexCssDefinesAllVars = () => {
  const root = process.cwd()
  const cssPath = path.resolve(root, 'src', 'index.css')
  const cssText = readUtf8(cssPath)
  assert.equal(cssText.match(/@import 'agentic-design-system\/graph-theme\.css';/gu)?.length, 1, 'Load the shared Graph theme mapping')
  assert.doesNotMatch(cssText, /--agentic-theme-[\w-]+\s*:/u, 'Shared theme mappings belong to Design System')
  if (!cssText.includes("@import './styles/kgTokens.generated.css'")) throw new Error('Expected index.css to load the generated token owner')
  const tokenCssText = readUtf8(path.resolve(root, 'src', 'styles', 'kgTokens.generated.css'))
  const vars = extractKgCssVarsFromCssText(cssText + '\n' + tokenCssText)
  for (let i = 0; i < AG_TOKEN_DEFS.length; i += 1) {
    const cssVar = AG_TOKEN_DEFS[i].cssVar
    if (!vars.has(cssVar)) {
      throw new Error(`Expected imported application token CSS to define ${cssVar}`)
    }
  }
}


export async function testKgTokenValidationAndAliases() {
  const { resolveKgTokens, buildKgTokenBundle } = await import('@/lib/ui/tokens-ssot')
  const base = { name: 'base', cssVar: '--kg-base' as const, type: 'color' as const,
    purpose: 'Base surface', light: '#ffffff', dark: '#000000', black: '#0a0a0a' }
  const alias = { ...base, name: 'alias', cssVar: '--kg-alias' as const,
    light: 'var(--kg-base)', dark: 'var(--kg-base, #000000)', black: 'var(--kg-base)',
    references: { light: 'base', dark: 'base', black: 'base' } }
  const shared = { ...base, name: 'shared-row', cssVar: '--kg-shared-row' as const, type: 'dimension' as const,
    light: 'var(--agentic-row-height)', dark: 'var(--agentic-row-height)', black: 'var(--agentic-row-height)' }
  assert.equal(resolveKgTokens([shared])[0].light, 'var(--agentic-row-height)')
  assert.throws(() => resolveKgTokens([{ ...shared, light: 'var(--agentic-unknown)' }]), /invalid literal/)
  assert.throws(() => resolveKgTokens([{ ...base, light: 'var(--agentic-row-height)' }]), /invalid literal/)
  const resolved = resolveKgTokens([alias, base])
  assert.equal(resolved[0].light, '#ffffff')
  assert.equal(resolved[0].dark, '#000000')
  assert.equal(resolved[0].black, '#0a0a0a')
  assert.equal(buildKgTokenBundle(AG_TOKEN_DEFS).tokens.length, AG_TOKEN_DEFS.length)
  for (const [definitions, message] of [
    [[base, base], /duplicate/],
    [[{ ...base, light: 'url(https://invalid.example)' }], /invalid literal/],
    [[{ ...base, light: 'rgb(999,0,0)' }], /invalid literal/],
    [[{ ...base, light: '#fff;display:none' }], /invalid literal/],
    [[alias], /missing reference/],
    [[{ ...base, type: 'number', light: '2', dark: '3', black: '4' }, alias], /type mismatch/],
    [[{ ...base, light: 'var(--kg-alias)', references: { light: 'alias' } }, alias], /cycle/],
    [[{ ...alias, light: 'var(--kg-base-bad)' }, base], /disagree/],
    [[{ ...base, cssVar: '--kg-other' }], /match name/],
    [[{ ...base, purpose: '' }], /purpose/],
    [[{ ...base, type: 'shadow', light: '0 0 -1px #fff', dark: '0 0 #000' }], /invalid literal/],
    [[{ ...base, references: { wrong: 'base' } }], /references/],
    [Array.from({ length: 257 }, () => base), /1..256/],
  ] as const) assert.throws(() => resolveKgTokens(definitions as unknown as typeof AG_TOKEN_DEFS), message)
  const deep = Array.from({ length: 17 }, (_, i) => ({ ...base, name: `token-${i}`, cssVar: `--kg-token-${i}` as const,
    ...(i < 16 ? { light: `var(--kg-token-${i + 1})`, references: { light: `token-${i + 1}` } } : {}) }))
  assert.throws(() => resolveKgTokens(deep), /depth/)
}

export async function testKgTokenExportsAreDeterministicAndBounded() {
  const { serializeKgTokens, buildKgTokenBundle, buildKgTokensCssText, renderKgTokensCss } = await import('@/lib/ui/tokens-ssot')
  const reversed = [...AG_TOKEN_DEFS].reverse()
  for (const target of ['css', 'json', 'typescript'] as const) {
    const result = serializeKgTokens(AG_TOKEN_DEFS, target)
    assert.equal(result, serializeKgTokens(reversed, target))
    assert.ok(new TextEncoder().encode(result).length <= 65536)
    assert.ok(result.includes('grph-shared/src/ui/kgTokens.ts'))
  }
  const bundle = JSON.parse(serializeKgTokens(AG_TOKEN_DEFS, 'json'))
  assert.deepEqual(bundle, buildKgTokenBundle(AG_TOKEN_DEFS))
  const typescript = serializeKgTokens(AG_TOKEN_DEFS, 'typescript')
  const tsPayload = typescript.slice(typescript.indexOf(' = ') + 3).replace(/ as const;\n$/, '')
  assert.deepEqual(JSON.parse(tsPayload), bundle)
  const css = serializeKgTokens(AG_TOKEN_DEFS, 'css')
  for (const token of bundle.tokens) for (const theme of ['light', 'dark', 'black'] as const) {
    assert.ok(css.includes(`${token.cssVar}: ${token.css[theme]};`))
  }
  assert.equal(css.match(/--kg-control-height:/g)?.length, 1, 'Joined themes inherit responsive layout from the base root')
  for (const theme of ['dark', 'black'] as const) {
    assert.doesNotMatch(buildKgTokensCssText(theme), /--kg-control-height:/)
    assert.match(buildKgTokensCssText(theme, { selector: ':root' }), /--kg-control-height: 28px;/, 'Standalone roots remain complete')
    assert.match(renderKgTokensCss(AG_TOKEN_DEFS, theme, ":root[data-theme='dark']"), /--kg-control-height: 28px;/, 'Generic renderer stays complete by default')
  }
  const dimension = { name: 'size', cssVar: '--kg-size' as const, type: 'dimension' as const,
    purpose: 'Layout size', light: '28px', dark: '28px', black: '28px' }
  const varying = { ...dimension, name: 'varying', cssVar: '--kg-varying' as const, dark: '44px', black: '48px' }
  const count = { ...dimension, name: 'count', cssVar: '--kg-count' as const, type: 'number' as const, light: '2', dark: '2', black: '2' }
  const alias = { ...dimension, name: 'alias', cssVar: '--kg-alias' as const,
    light: 'var(--kg-varying)', dark: 'var(--kg-varying)', black: 'var(--kg-varying)',
    references: { light: 'varying', dark: 'varying', black: 'varying' } }
  const definitions = [dimension, varying, count, alias]
  const inherited = renderKgTokensCss(definitions, 'dark', ":root[data-theme='dark']", false, { inheritLayout: true })
  assert.doesNotMatch(inherited, /--kg-(?:size|count):/)
  assert.match(inherited, /--kg-varying: 44px;/, 'Theme-dependent dimensions retain their declaration')
  assert.match(inherited, /--kg-alias: var\(--kg-varying\);/, 'References are resolved before deciding whether layout is invariant')
  assert.match(renderKgTokensCss(definitions, 'dark', ':root', false, { inheritLayout: true }), /--kg-size: 28px;/)
  assert.throws(() => renderKgTokensCss([alias], 'dark', ":root[data-theme='dark']", false, { inheritLayout: true }), /missing reference/)
  assert.throws(() => serializeKgTokens(AG_TOKEN_DEFS, 'native' as 'css'), /unsupported/)
  assert.throws(() => buildKgTokensCssText('light', { selector: ':root { color: red; }' }), /selector/)
  const excessive = Array.from({ length: 256 }, (_, i) => ({ ...AG_TOKEN_DEFS[0], name: `token-${i}`,
    cssVar: `--kg-token-${i}` as const, purpose: 'x'.repeat(512) }))
  assert.throws(() => serializeKgTokens(excessive, 'json'), /64 KiB/)
  const boundary = Array.from({ length: 70 }, (_, i) => ({ name: `token-${i}`,
    cssVar: `--kg-token-${i}` as `--kg-${string}`, type: 'color' as const, purpose: 'x'.repeat(512),
    light: '#ffffff', dark: '#000000', black: '#0a0a0a' }))
  assert.ok(new TextEncoder().encode(JSON.stringify(buildKgTokenBundle(boundary))).length <= 65536)
  const generated = readUtf8(path.resolve(process.cwd(), 'src/styles/kgTokens.generated.css'))
  const profile = JSON.parse(readUtf8(path.resolve(process.cwd(), '../grph-shared/src/ui/graph-profile.json')))
  const pin = JSON.parse(readUtf8(path.resolve(process.cwd(), '../grph-shared/src/ui/graph-profile.pin.json')))
  const { deriveDesignRuntimeProfile } = await import('grph-shared/ui/fontStacks')
  const shared = JSON.parse(readUtf8(path.resolve(process.cwd(), '../grph-shared/src/ui/shared-ui-profile.json')))
  const runtime = readUtf8(path.resolve(process.cwd(), '../grph-shared/src/ui/design-runtime-profile.json'))
  assert.equal(runtime, JSON.stringify(deriveDesignRuntimeProfile([profile, shared])) + '\n')
  assert.equal(pin.profile.runtimeSha256, `sha256:${createHash('sha256').update(runtime).digest('hex')}`)
  assert.throws(() => deriveDesignRuntimeProfile([profile, profile]), /Duplicate/)
  assert.equal(AG_TOKEN_DEFS.length, 49)
  assert.equal(pin.profile.projectionSha256, `sha256:${createHash('sha256').update(generated).digest('hex')}`)
  assert.equal(pin.profile.sourceSha256, `sha256:${createHash('sha256').update(readUtf8(path.resolve(process.cwd(), '../grph-shared/src/ui/graph-profile.json'))).digest('hex')}`)
  assert.ok(generated.includes(":root[data-theme='dark'][data-dark-variant='black']"))
  assert.ok(buildUiTypographyCss().includes('--kg-text-sm: var(--agentic-font-size-body)'))
  for (const file of ['src/index.css', 'src/styles/shared-borders.css', 'src/styles/responsive-toolbar.css', 'src/styles/design-system-responsive.css']) {
    const authored = readUtf8(path.resolve(process.cwd(), file))
    for (const token of profile.tokens) assert.ok(!authored.includes(`${token.cssVar}:`), `Local token override in ${file}: ${token.cssVar}`)
  }

}
