import test from 'node:test'
import assert from 'node:assert/strict'
import { selectDefaultWebsitePageUrls } from '../lib/websites/websiteImportSelection'

test('website default selection puts the entry and common top-level pages first and caps at ten', () => {
  const pages = [
    { url: 'https://site.test/docs/entry', path: '/docs/entry' },
    { url: 'https://site.test/blog/post-1', path: '/blog/post-1' },
    { url: 'https://site.test/contact', path: '/contact' },
    { url: 'https://site.test/pricing', path: '/pricing' },
    { url: 'https://site.test/about', path: '/about' },
    { url: 'https://site.test/products', path: '/products' },
    { url: 'https://site.test/services', path: '/services' },
    { url: 'https://site.test/docs', path: '/docs' },
    { url: 'https://site.test/faq', path: '/faq' },
    { url: 'https://site.test/features', path: '/features' },
    { url: 'https://site.test/extra', path: '/extra' },
    { url: 'https://outside.test/about', path: '/about' },
    { url: 'not a URL', path: '/invalid' },
  ]
  const selected = selectDefaultWebsitePageUrls(pages, 'https://site.test/docs/entry', 20)
  assert.equal(selected.length, 10)
  assert.equal(selected[0], 'https://site.test/docs/entry')
  assert.deepEqual(selected.slice(1, 7), [
    'https://site.test/about', 'https://site.test/products', 'https://site.test/services',
    'https://site.test/pricing', 'https://site.test/features', 'https://site.test/contact',
  ])
  assert.equal(new Set(selected).size, selected.length)
  assert.ok(selected.every(url => new URL(url).origin === 'https://site.test'))
})

test('website default selection is deterministic and can be narrowed', () => {
  const pages = ['z', 'a', 'b', 'c'].map(name => ({ url: `https://site.test/${name}`, path: `/${name}` }))
  const once = selectDefaultWebsitePageUrls(pages, 'https://site.test/')
  const twice = selectDefaultWebsitePageUrls([...pages].reverse(), 'https://site.test/')
  assert.deepEqual(once, twice)
  assert.equal(selectDefaultWebsitePageUrls(pages, 'https://site.test/', 2).length, 2)
})
