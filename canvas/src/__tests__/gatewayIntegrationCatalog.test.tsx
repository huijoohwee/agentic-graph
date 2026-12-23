import assert from 'node:assert/strict'
import { test } from 'node:test'
import React from 'react'
import { selectIntegrationCatalog } from 'agentic-gateway/integration-catalog'
import { renderToStaticMarkup } from 'react-dom/server'
import '@/tests/lib/registerCssLoader'

const { default: GatewayIntegrationCatalog, gatewayCatalogEntries } = await import('@/features/panels/views/GatewayIntegrationCatalog')

test('Gateway facets share one catalog and deduplicate overlapping entries', () => {
  const entries = gatewayCatalogEntries(['api', 'sdk'])
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length)
  assert.ok(gatewayCatalogEntries(['commerce'], 'hitpay').some(entry => entry.id === 'capability:commerce/hitpay'))
  for (const facet of ['integrations', 'commerce', 'mcp', 'api', 'sdk', 'plugins'] as const) {
    for (const query of ['', 'hitpay']) {
      assert.deepEqual(gatewayCatalogEntries([facet], query), selectIntegrationCatalog(facet, query))
    }
  }
})

test('Gateway contract panel filters and renders source attribution', () => {
  const html = renderToStaticMarkup(<GatewayIntegrationCatalog facets={['commerce']} searchQuery="hitpay" />)
  assert.match(html, /Gateway connector contracts/)
  assert.match(html, /commerce\/hitpay/)
  assert.match(html, /connectors\/profiles.json/)
  assert.equal(renderToStaticMarkup(<GatewayIntegrationCatalog facets={['api']} searchQuery="no-such-integration" />), '')
})
