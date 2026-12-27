import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAgentReadyCommerceChecks } from '../agent-ready-commerce-checks.mjs'
import { assertPagesRuleLimits, countDynamicRedirects, countHeaderRules } from '../lib/pages-rule-limits.mjs'
import { buildAgenticGraphRedirects } from '../production-pages-routing.mjs'

// What the site owner keeps ahead of the generated routes: a wildcard followed by exact rules.
const existing = ['/gamexr/* /content/gamexr/:splat 200',
  ...Array.from({ length: 30 }, (_, index) => `/owner-${index} /content/owner-${index} 301`)].join('\n') + '\n'
const rootFiles = Array.from({ length: 30 }, (_, index) => `file-${index}.json`)

// The rules Cloudflare Pages keeps: it stops reading at the limit.
const keptByPages = text => {
  const kept = []
  let dynamic = 0
  for (const line of text.split('\n').filter(value => value.startsWith('/'))) {
    if (dynamic || line.split(' ')[0].includes('*')) dynamic += 1
    if (dynamic >= 100) break
    kept.push(line)
  }
  return kept
}

test('generated exact routes stay out of the wildcard limit, so no storefront rule is dropped', () => {
  const routes = buildAgenticGraphRedirects({ existing, rootFiles })
  const kept = keptByPages(routes)
  assert.ok(countDynamicRedirects(routes) < 70, `${countDynamicRedirects(routes)} rules count towards the limit`)
  for (const rule of ['/MiaoXYZ /content/MiaoXYZ/index.html 200', '/MiaoXYZ/ /content/MiaoXYZ/index.html 200',
    '/MiaoXYZ/* /content/MiaoXYZ/:splat 200', '/content/MiaoXYZ/ /MiaoXYZ/ 301', '/content/MiaoXYZ/* /MiaoXYZ/:splat 301']) {
    assert.equal(kept.filter(line => line === rule).length, 1, rule)
  }
  assert.equal(buildAgenticGraphRedirects({ existing: routes, rootFiles }), routes)
})

test('a build that reaches either Cloudflare Pages limit stops', () => {
  const wildcards = count => Array.from({ length: count }, (_, index) => `/w${index}/* /x 301`).join('\n')
  const headers = count => Array.from({ length: count }, (_, index) => `/h${index}\n  X-Test: 1`).join('\n')
  assert.equal(countDynamicRedirects('/a /b 301\n/c/* /d 301\n/e /f 301\n'), 2)
  assert.equal(countHeaderRules(headers(3)), 3)
  assertPagesRuleLimits({ redirects: wildcards(99), headers: headers(99) })
  assert.throws(() => assertPagesRuleLimits({ redirects: wildcards(100), headers: '' }), /_redirects has 100 rules/)
  assert.throws(() => assertPagesRuleLimits({ redirects: '', headers: headers(100) }), /_headers has 100 rules/)
})

test('release smoke opens the MiaoXYZ storefront and its script', async () => {
  const checks = buildAgentReadyCommerceChecks({ originUrl: 'https://airvio.co', includeX402: false })
  const page = checks.find(check => check.name === 'miaoxyz-storefront')
  const script = checks.find(check => check.name === 'miaoxyz-storefront-app')
  assert.equal(page.url, 'https://airvio.co/MiaoXYZ/')
  assert.equal(await page.assert(new Response('', { status: 200 }), '<title>MiaoXYZ — Bouquet studio</title>'), true)
  assert.equal(await page.assert(new Response('', { status: 404 }), '<title>MiaoXYZ</title>'), false)
  assert.equal(await script.assert(new Response('', { headers: { 'content-type': 'application/javascript' } })), true)
  assert.equal(await script.assert(new Response('', { headers: { 'content-type': 'text/html' } })), false)
})
