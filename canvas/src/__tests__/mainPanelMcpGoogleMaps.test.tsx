import React from 'react'
import { createRoot } from 'react-dom/client'
import McpHubView from '@/features/panels/views/McpHubView'
import {
  GOOGLE_MAPS_MCP_DOC_AREA,
  GOOGLE_MAPS_MCP_DOCS_URL,
  buildGoogleMapsCodexMcpAddCommand,
  buildGoogleMapsMcpReadinessManifestJson,
  buildGoogleMapsRemoteMcpConfigJson,
  getGoogleMapsMcpApiRowAnchorId,
} from '@/features/panels/views/googleMapsMcpApiDocs'
import {
  GOOGLE_MAPS_MCP_API_KEY_HEADER,
  GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT,
  GOOGLE_MAPS_MCP_CLOUD_SERVICE,
  GOOGLE_MAPS_MCP_OAUTH_SCOPE,
  GOOGLE_MAPS_MCP_PLACEHOLDER_API_KEY_ENV,
  GOOGLE_MAPS_MCP_REMOTE_URL,
  GOOGLE_MAPS_MCP_SERVER_KEY,
  GOOGLE_MAPS_MCP_TOOL_NAMES,
} from '@/features/integrations/googleMapsMcpSsot'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { initWindowHarness } from '@/tests/lib/windowHarness'
import { MemoryStorage } from '@/tests/lib/memoryStorage'
import { installDeterministicRaf, mountReactRoot, unmountReactRoot } from '@/tests/lib/reactRootHarness'
import { useGraphStore } from '@/hooks/useGraphStore'

const withRenderedMcpHub = async (assertions: (container: Element) => void): Promise<void> => {
  const storage = new MemoryStorage()
  const { restore: restoreWindow } = initWindowHarness({ storage })
  const { dom, restore: restoreDom } = initJsdomHarness()
  let root: ReturnType<typeof createRoot> | null = null

  try {
    const anyWindow = dom.window as unknown as { requestAnimationFrame?: (cb: (ts: number) => void) => number }
    anyWindow.requestAnimationFrame = installDeterministicRaf(dom.window)
    useGraphStore.getState().resetAll()

    const doc = dom.window.document
    const container = doc.createElement('section')
    doc.body.appendChild(container)
    root = createRoot(container as unknown as HTMLElement)
    await mountReactRoot(
      root,
      React.createElement(McpHubView, { searchQuery: 'googleMapsMcp' } as never),
      { window: dom.window, frames: 6 },
    )
    assertions(container)
  } finally {
    try {
      if (root) await unmountReactRoot(root, { window: dom.window })
    } catch {
      void 0
    }
    restoreDom()
    restoreWindow()
  }
}

const assertNoGoogleMapsSecretMaterial = (text: string): void => {
  ;[
    'AIzaSy',
    'ya29.',
    'YOUR_API_KEY',
    'your_api_key',
    '?key=',
    '&key=',
    'sk-',
  ].forEach(token => {
    if (text.includes(token)) {
      throw new Error(
        `expected Google Maps MCP output to omit secret or URL key token ${JSON.stringify(token)}, got ${JSON.stringify(text)}`,
      )
    }
  })
}

export async function testMcpHubSurfacesGoogleMapsMcpConfig() {
  await withRenderedMcpHub(container => {
    const text = container.textContent || ''
    const inputValues = Array.from(container.querySelectorAll('input, textarea'))
      .map(el => (el as HTMLInputElement).value || '')
      .join('\n')
    const combined = `${text}\n${inputValues}`
    ;[
      GOOGLE_MAPS_MCP_DOC_AREA,
      GOOGLE_MAPS_MCP_SERVER_KEY,
      GOOGLE_MAPS_MCP_REMOTE_URL,
      GOOGLE_MAPS_MCP_CLOUD_SERVICE,
      GOOGLE_MAPS_MCP_API_KEY_HEADER,
      GOOGLE_MAPS_MCP_OAUTH_SCOPE,
      GOOGLE_MAPS_MCP_DOCS_URL,
      '"providerHardCapUsd": 0',
      ...GOOGLE_MAPS_MCP_TOOL_NAMES,
    ].forEach(token => {
      if (!text.includes(token)) {
        throw new Error(`expected Google Maps MCP hub text ${JSON.stringify(token)}, got ${JSON.stringify(text)}`)
      }
    })
    if (!inputValues.includes('providerHardCapUsd=0')) {
      throw new Error(`expected Google Maps MCP zero-cap row input value, got ${JSON.stringify(inputValues)}`)
    }
    const anchor = getGoogleMapsMcpApiRowAnchorId('googleMapsMcp.remote.url')
    if (!anchor.startsWith('mcp-row-google-maps-')) {
      throw new Error(`unexpected Google Maps MCP row anchor id ${anchor}`)
    }
    assertNoGoogleMapsSecretMaterial(combined)
  })
}

export function testGoogleMapsMcpGeneratedConfigsStayRemoteAndNonSecret() {
  const codex = buildGoogleMapsCodexMcpAddCommand()
  if (codex !== `codex mcp add ${GOOGLE_MAPS_MCP_SERVER_KEY} --url '${GOOGLE_MAPS_MCP_REMOTE_URL}'`) {
    throw new Error(`unexpected Codex command: ${codex}`)
  }

  const configText = buildGoogleMapsRemoteMcpConfigJson()
  const parsed = JSON.parse(configText) as {
    mcpServers?: Record<string, { type?: string; url?: string; headers?: Record<string, string> }>
  }
  const server = parsed.mcpServers?.[GOOGLE_MAPS_MCP_SERVER_KEY]
  if (server?.type !== 'streamable-http' || server.url !== GOOGLE_MAPS_MCP_REMOTE_URL) {
    throw new Error(`expected streamable-http Google Maps MCP config, got ${JSON.stringify(parsed)}`)
  }
  if (server.headers?.[GOOGLE_MAPS_MCP_API_KEY_HEADER] !== `\${${GOOGLE_MAPS_MCP_PLACEHOLDER_API_KEY_ENV}}`) {
    throw new Error(`expected host env placeholder header, got ${JSON.stringify(server)}`)
  }
  assertNoGoogleMapsSecretMaterial(`${codex}\n${configText}`)
}

export function testGoogleMapsMcpReadinessManifestEnforcesZeroCapAndTerms() {
  const manifestText = buildGoogleMapsMcpReadinessManifestJson()
  const parsed = JSON.parse(manifestText) as {
    googleMapsExperienceMcp?: {
      mcpServer?: { remoteUrl?: string; transport?: string; tools?: string[] }
      boundaries?: {
        providerHardCapUsd?: number
        proSkuBlockedByDefault?: boolean
        browserStoresCredentials?: boolean
        urlQueryKeyForbidden?: boolean
        requiredAttributionText?: string
        nonGoogleBaseMapOverlayAllowed?: boolean
        modelTrainingAllowed?: boolean
        ephemeralContentTokenPersisted?: boolean
      }
    }
  }
  const server = parsed.googleMapsExperienceMcp?.mcpServer
  const boundaries = parsed.googleMapsExperienceMcp?.boundaries
  if (server?.remoteUrl !== GOOGLE_MAPS_MCP_REMOTE_URL || server.transport !== 'streamable-http') {
    throw new Error(`unexpected Google Maps MCP server block: ${JSON.stringify(server)}`)
  }
  if (JSON.stringify(server.tools) !== JSON.stringify([...GOOGLE_MAPS_MCP_TOOL_NAMES])) {
    throw new Error(`unexpected Google Maps MCP tools list: ${JSON.stringify(server.tools)}`)
  }
  if (
    boundaries?.providerHardCapUsd !== 0
    || boundaries.proSkuBlockedByDefault !== true
    || boundaries.browserStoresCredentials !== false
    || boundaries.urlQueryKeyForbidden !== true
    || boundaries.requiredAttributionText !== GOOGLE_MAPS_MCP_ATTRIBUTION_TEXT
    || boundaries.nonGoogleBaseMapOverlayAllowed !== false
    || boundaries.modelTrainingAllowed !== false
    || boundaries.ephemeralContentTokenPersisted !== false
  ) {
    throw new Error(`unexpected Google Maps MCP boundary flags: ${JSON.stringify(boundaries)}`)
  }
  assertNoGoogleMapsSecretMaterial(manifestText)
}
