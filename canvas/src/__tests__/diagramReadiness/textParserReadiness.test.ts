import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { sanitizeMermaidSvg } from '@/lib/mermaid/mermaidSvg'
import { renderMermaidWithRuntime } from '@/lib/mermaid/mermaidRuntime'
import { sanitizeIframeSrcdoc } from '@/lib/render/sanitizeIframeSrcdoc'
import { serializeGraphToMermaid, resolveMermaidExportText } from '@/lib/mermaid/serializeGraphToMermaid'
import { replaceMermaidGitGraphCodeInMarkdown } from '@/lib/mermaid/mermaidGitGraphEdit'
import { buildElkLayout } from '@/components/FlowCanvas/elkLayout'
import { buildDagreLayout, buildDagreLayoutDetailed } from '@/components/FlowCanvas/layout'
import { routeFlowEdgeOrtho } from '@/components/FlowCanvas/edgeRouting'
import type { FlowConfig } from '@/components/FlowCanvas/config'
import { parseMermaidFrontmatter } from '@/features/parsers/markdownJsonLdMermaidParser'
import { builtInParsers } from '@/features/parsers/default'
import { parseMarkdownBlocks, parseMarkdownFrontmatter, splitMarkdownLines } from '@/lib/markdown'
import { syncSourceFileTextFromParsedGraph } from '@/hooks/store/graph-data-slice/graphDataFrontmatterFlowSync'
import { buildMarkdownJsonLd } from '@/lib/parsers/markdownJsonLd.impl'
import { parseJsonLd } from '@/lib/graph/jsonld/parse'
import type { GraphData } from '@/lib/graph/types'

const DEFAULT_ELK_CONFIG: FlowConfig = {
  engine: 'elk',
  node: { widthPx: 180, heightPx: 48, paddingX: 12, paddingY: 8 },
  handle: { sizePx: 10, lineHeightPx: 16 },
  elk: {
    direction: 'RIGHT',
    algorithm: 'layered',
    layoutTimeoutMs: 1000,
    nodeNodeSpacingPx: 24,
    layerSpacingPx: 56,
    edgeNodeSpacingPx: 16,
  },
}

test('P0-1: sanitizeMermaidSvg uses DOMPurify, strips SVG/foreignObject/SMIL XSS, and fails closed on parse errors', () => {
  const { restore } = initJsdomHarness()
  try {
    const hostileSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 300 120" onload="alert(1)">',
      '<style>@import url("https://evil.test/x.css"); .node rect { fill: #eee; }</style>',
      '<script>window.__pwned = true</script>',
      '<foreignObject width="120" height="40">',
      '  <div xmlns="http://www.w3.org/1999/xhtml" onclick="alert(2)">',
      '    <span class="nodeLabel">Safe Label</span>',
      '    <iframe srcdoc="&lt;script&gt;alert(3)&lt;/script&gt;"></iframe>',
      '    <meta http-equiv="refresh" content="0;url=javascript:alert(4)"/>',
      '  </div>',
      '</foreignObject>',
      '<a href="javascript:alert(5)" xlink:href="data:text/html,&lt;script&gt;alert(6)&lt;/script&gt;"><rect width="20" height="20"/></a>',
      '<a id="anchor-ok" href="#section-1"><text>Jump</text></a>',
      '<use href="https://evil.test/sprite.svg#xss" xlink:href="https://evil.test/sprite.svg#xss"/>',
      '<image href="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+"/>',
      '<set attributeName="href" to="javascript:alert(7)"/>',
      '<animate attributeName="xlink:href" values="javascript:alert(8)"/>',
      '</svg>',
    ].join('')

    const sanitized = sanitizeMermaidSvg(hostileSvg)
    assert.ok(sanitized.startsWith('<svg'), 'expected valid sanitized SVG output')
    assert.ok(!sanitized.includes('<script'), 'script tag must be stripped')
    assert.ok(!sanitized.includes('<iframe'), 'iframe inside foreignObject must be stripped')
    assert.ok(!sanitized.includes('<meta'), 'meta inside foreignObject must be stripped')
    assert.ok(!sanitized.includes('<set'), 'SMIL set must be stripped')
    assert.ok(!sanitized.includes('<animate'), 'SMIL animate must be stripped')
    assert.ok(!/on(?:load|click)\s*=/i.test(sanitized), 'event handlers must be stripped')
    assert.ok(!/javascript:/i.test(sanitized), 'javascript: URIs must be stripped')
    assert.ok(!/data:text\/html/i.test(sanitized), 'data:text/html URIs must be stripped')
    assert.ok(!/data:image\/svg/i.test(sanitized), 'data:image/svg+xml URIs must be stripped')
    assert.ok(!sanitized.includes('evil.test/sprite.svg'), 'external <use> href must be stripped')
    assert.ok(!sanitized.includes('@import'), 'CSS @import must be stripped')
    assert.ok(sanitized.includes('Safe Label'), 'benign foreignObject text label must survive')
    assert.ok(sanitized.includes('href="#section-1"'), 'internal fragment anchor must survive')

    // Malformed XML (including unescaped `<` inside attribute values) MUST fail closed to empty string.
    assert.equal(sanitizeMermaidSvg('<svg><g onload="alert(1)"><unclosed</svg>'), '')
    assert.equal(sanitizeMermaidSvg('<svg xmlns="http://www.w3.org/2000/svg"><iframe srcdoc="<script>alert(1)</script>"></iframe></svg>'), '')
    assert.equal(sanitizeMermaidSvg('<div><img src=x onerror=alert(1)></div>'), '')
  } finally {
    restore()
  }
})

test('P0-1: Mermaid runtime and preview enforce strict securityLevel and sanitizeIframeSrcdoc blocks entity bypasses', async () => {
  const previewSrc = readFileSync(
    resolve(process.cwd(), 'src', 'lib', 'panels', 'views', 'preview-panel', 'ui', 'MermaidDiagram.impl.tsx'),
    'utf8',
  )
  assert.ok(!previewSrc.includes("securityLevel: 'loose'"), 'MermaidDiagram.impl.tsx must not configure loose securityLevel')
  assert.ok(previewSrc.includes("securityLevel: 'strict'"), 'MermaidDiagram.impl.tsx must enforce strict securityLevel')

  const testGlobal = globalThis as unknown as { __AG_TEST_MERMAID_API__?: unknown }
  const prior = testGlobal.__AG_TEST_MERMAID_API__
  let capturedSecurityLevel = ''
  testGlobal.__AG_TEST_MERMAID_API__ = {
    initialize: (cfg: Record<string, unknown>) => {
      capturedSecurityLevel = String(cfg.securityLevel || '')
    },
    render: async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }),
  }
  try {
    await renderMermaidWithRuntime({
      renderId: 'strict-check',
      code: 'flowchart LR\n  A-->B',
      config: { securityLevel: 'loose' } as never,
    })
    assert.equal(capturedSecurityLevel, 'strict', 'mermaidRuntime must override loose securityLevel to strict')
  } finally {
    testGlobal.__AG_TEST_MERMAID_API__ = prior
  }

  const encodedBypass = '<a href="&#x6a;&#x61;vascript:alert(1)">Click</a><script>evil()</script><iframe srcdoc="x"></iframe>'
  const headlessCleaned = sanitizeIframeSrcdoc(encodedBypass)
  assert.ok(!headlessCleaned.includes('alert(1)') && !headlessCleaned.includes('<script') && !headlessCleaned.includes('<iframe'))

  const { restore } = initJsdomHarness()
  try {
    const domCleaned = sanitizeIframeSrcdoc(encodedBypass)
    assert.ok(!domCleaned.includes('alert(1)') && !domCleaned.includes('<script') && !domCleaned.includes('<iframe'))
  } finally {
    restore()
  }
})

test('P0-6: buildElkLayout solves port-aware compound layered layouts without mock injection and Dagre handles compound subgraphs', async () => {
  const graphData: GraphData = {
    type: 'Graph',
    nodes: [
      { id: 'src', label: 'Source', type: 'Widget', properties: { 'schema:fields': ['out_first', 'out_second'] } },
      { id: 'zTopTarget', label: 'Top Target', type: 'Widget', properties: { 'flow:subgraphId': 'sg_a' } },
      { id: 'aBottomTarget', label: 'Bottom Target', type: 'Widget', properties: { 'flow:subgraphId': 'sg_a', width: 240, height: 84 } },
      { id: 'sink', label: 'Sink', type: 'Widget', properties: {} },
    ],
    edges: [
      { id: 'e_top', source: 'src', target: 'zTopTarget', label: 'flow', properties: { 'flow:sourcePortKey': 'field:out_first', 'flow:targetPortKey': 'in' } },
      { id: 'e_bot', source: 'src', target: 'aBottomTarget', label: 'flow', properties: { 'flow:sourcePortKey': 'field:out_second', 'flow:targetPortKey': 'in' } },
      { id: 'e_sink', source: 'aBottomTarget', target: 'sink', label: 'flow', properties: {} },
      { id: 'e_cycle', source: 'sink', target: 'src', label: 'feedback', properties: {} },
    ],
    metadata: {
      'kg:subgraphs': [{ id: 'sg_a', label: 'Cluster A', memberNodeIds: ['zTopTarget', 'aBottomTarget'] }],
    },
  }

  const elkPos = await buildElkLayout({ graphData, config: DEFAULT_ELK_CONFIG })
  assert.equal(Object.keys(elkPos).length, 4, 'unmocked buildElkLayout must position all 4 nodes')
  assert.ok(elkPos.src!.x < elkPos.zTopTarget!.x, 'src should precede zTopTarget in RIGHT direction')
  assert.ok(elkPos.zTopTarget!.y < elkPos.aBottomTarget!.y, 'port 0 target should be placed above port 1 target despite alphabetical ID order')
  assert.ok(elkPos.aBottomTarget!.x < elkPos.sink!.x, 'aBottomTarget should precede sink')

  const detailed = buildDagreLayoutDetailed({
    nodes: graphData.nodes.map(n => ({ id: n.id, properties: n.properties as Record<string, unknown> })),
    edges: [
      { id: 'e1', source: 'src', target: 'zTopTarget' },
      { id: 'e2', source: 'src', target: 'aBottomTarget' },
      { id: 'e3', source: 'aBottomTarget', target: 'sink' },
    ],
    rankdir: 'LR',
    subgraphs: [{ id: 'sg_a', memberNodeIds: ['zTopTarget', 'aBottomTarget'] }],
  })
  assert.equal(Object.keys(detailed.positions).length, 4)
  assert.ok(detailed.groupBounds.sg_a && detailed.groupBounds.sg_a.width >= 240, 'compound Dagre must compute subgraph bounds with dynamic node sizes')
  assert.ok(Object.keys(detailed.edgeBendPoints).length >= 2, 'Dagre must emit bend points')

  const bendMap: Record<string, Array<{ x: number; y: number }>> = {}
  const compat = buildDagreLayout({
    nodes: [{ id: 'n1' }, { id: 'n2' }],
    edges: [{ id: 'n1-n2', source: 'n1', target: 'n2' }],
    rankdir: 'TB',
    edgeBendPointsOut: bendMap,
  })
  assert.ok(compat.n1!.y < compat.n2!.y)
  const ortho = routeFlowEdgeOrtho({
    rankdir: 'TB',
    start: compat.n1!,
    end: compat.n2!,
    obstacles: [],
    marginPx: 4,
    laneStepPx: 12,
    maxLanes: 4,
    bendPoints: bendMap['n1-n2'],
  })
  assert.ok(ortho.length >= 2)
})

test('P1-1 & P1-2: Flowchart multi-links/semicolons, extended Mermaid families, and resilient sequence projection preserve all nodes/edges', () => {
  const flowGraph = parseJsonLd(buildMarkdownJsonLd(
    'flow.md',
    [
      '```mermaid',
      'flowchart LR',
      '  subgraph sg1 ["Core Cluster"]',
      '    direction TB',
      '    A[Ingest] & B[Validate] --> C{Route}; C -->|ok| D((Done))',
      '  end',
      '```',
    ].join('\n'),
  ))
  const mNodes = flowGraph.nodes.filter(n => n.type === 'MermaidNode')
  const nodeNames = mNodes.map(n => String(n.properties?.nodeName || '')).sort()
  assert.deepEqual(nodeNames, ['A', 'B', 'C', 'D'], 'direction TB must not become a node, and & / ; must keep all nodes')
  const pointsTo = flowGraph.edges.filter(e => e.label === 'pointsTo')
  assert.equal(pointsTo.length, 3, 'expected A->C, B->C, and C->D edges')

  // Resilient sequence graph projection with loop, opt, par, rect, title, %%{init}%%, ->>+, -x:
  const seqGraph = parseJsonLd(buildMarkdownJsonLd(
    'seq.md',
    [
      '```mermaid',
      '%%{init: {"theme": "neutral"}}%%',
      'sequenceDiagram',
      '  title Payment Authorization',
      '  autonumber',
      '  actor User',
      '  participant API as Gateway API',
      '  participant Ledger',
      '  rect rgb(240, 248, 255)',
      '    User->>+API: Authorize',
      '    loop Retry up to 3x',
      '      API->>Ledger: Reserve funds',
      '      opt Insufficient balance',
      '        Ledger--xAPI: Declined',
      '      end',
      '    end',
      '    API-->>-User: Receipt',
      '  end',
      '```',
    ].join('\n'),
  ))
  const seqParticipants = seqGraph.nodes.filter(n => n.type === 'MermaidNode' && n.properties?.sequenceParticipant)
  const seqEdges = seqGraph.edges.filter(e => e.properties?.sequenceEventId)
  assert.equal(seqParticipants.length, 3, 'resilient sequence projection must keep all 3 participants')
  assert.equal(seqEdges.length, 4, 'resilient sequence projection must keep all 4 messages despite loop/opt/rect/->>+/-x/init')

  // Extended Mermaid families project native MermaidNode topology:
  for (const snippet of [
    'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE_ITEM : contains',
    'classDiagram\n  class Service {\n    +run()\n  }\n  Service --> Repository : uses',
    'stateDiagram-v2\n  [*] --> Pending\n  Pending --> Settled : capture',
    'mindmap\n  root((Platform))\n    Auth\n    Billing',
    'architecture-beta\n  group cloud(cloud)[Cloud]\n  service api(server)[API] in cloud\n  service db(database)[DB] in cloud\n  api:R --> L:db',
    'eventmodeling\n  tf 01 ui CheckoutForm\n  tf 02 cmd SubmitOrder\n  tf 03 evt OrderSubmitted',
  ]) {
    const created: Array<Record<string, unknown>> = []
    const rels: Array<{ key: string }> = []
    parseMermaidFrontmatter(snippet, {
      gid: 'ext',
      docId: 'doc:ext',
      startIndex: 0,
      ensureNode: n => created.push(n),
      addRel: (_s, key) => rels.push({ key }),
      mkMeta: () => ({}),
    })
    assert.ok(created.some(n => n['@type'] === 'MermaidNode'), `expected MermaidNode projection for:\n${snippet}`)
    assert.ok(rels.some(r => r.key === 'pointsTo'), `expected pointsTo edges for:\n${snippet}`)
  }
})

test('P1-3 & P2-1: Sync/async Mermaid geometry parity, standalone YAML parser, streaming frontmatter, sync guard, GitGraph flow_diagrams writeback, and Mermaid serializer', async () => {
  const mdParser = builtInParsers.find(p => String(p.id) === 'markdown')!
  const fmMermaidDoc = [
    '---',
    'mermaid: |',
    '  flowchart LR',
    '    subgraph cluster_1 ["Stage 1"]',
    '      N1[Start] --> N2[Finish]',
    '    end',
    '---',
    '# Doc',
  ].join('\n')
  const syncParsed = mdParser.parse('stage.md', fmMermaidDoc)
  const asyncParsed = await mdParser.parseAsync!('stage.md', fmMermaidDoc)
  const syncNodes = syncParsed.graphData.nodes.filter(n => n.type === 'MermaidNode')
  const asyncNodes = asyncParsed.graphData.nodes.filter(n => n.type === 'MermaidNode')
  assert.equal(syncNodes.length, 2)
  assert.ok(syncNodes.every(n => typeof n.x === 'number' && Number.isFinite(n.x) && typeof n.y === 'number' && Number.isFinite(n.y)))
  assert.equal(asyncNodes.length, 2)
  assert.ok(asyncNodes.every(n => typeof n.x === 'number' && Number.isFinite(n.x)))

  // Standalone YAML flow parser:
  const yamlParser = builtInParsers.find(p => String(p.id) === 'yaml')!
  assert.ok(yamlParser, 'expected built-in yaml parser')
  assert.equal(yamlParser.match('pipeline.yaml', 'flow:\n  nodes:\n    - id: a\n      label: A\n  edges: []\n'), true)
  const yamlParsed = yamlParser.parse(
    'pipeline.yaml',
    'flow:\n  nodes:\n    - id: ingest\n      label: Ingest\n    - id: index\n      label: Index\n  edges:\n    - id: e1\n      source: ingest\n      target: index\n',
  )
  assert.equal(yamlParsed.graphData.nodes.length, 2)
  assert.equal(yamlParsed.graphData.edges.length, 1)

  // Streaming incomplete `---` YAML frontmatter recovery:
  const partialLines = splitMarkdownLines('---\ntitle: "Streaming Diagram"\nflow:\n  nodes:\n    - id: n1\n      label: Node 1')
  const fmRes = parseMarkdownFrontmatter(partialLines)
  assert.equal(fmRes.meta.title, 'Streaming Diagram')
  assert.equal(fmRes.startIndex, partialLines.length)
  assert.deepEqual(parseMarkdownBlocks(partialLines, fmRes.startIndex), [], 'incomplete frontmatter must not leak into Markdown body blocks')

  // Composed-mode frontmatter sync guard: plain Markdown / Mermaid files must NOT get polluted with `flow:` frontmatter!
  const plainFileText = '# Plain Notes\n\n```mermaid\nflowchart LR\n  A --> B\n```\n'
  const syncOut = syncSourceFileTextFromParsedGraph({
    state: { markdownDocumentName: '/notes.md' } as never,
    sourceFiles: [{ id: 'sf1', name: 'notes.md', text: plainFileText, enabled: true, status: 'parsed' } as never],
    fileIndex: 0,
    parsedGraphData: syncParsed.graphData,
  })
  assert.equal(syncOut.sourceFiles[0]!.text, plainFileText, 'non-frontmatter-flow graph must not inject flow: YAML into plain Markdown')

  // GitGraph `flow_diagrams` writeback updates `flow_diagrams.*.value` in-place instead of clobbering top-level `mermaid:`:
  const flowDiagMd = [
    '---',
    'flow_diagrams:',
    '  repo_history:',
    '    type: mermaid_gitgraph',
    '    value: |-',
    '      gitGraph',
    '        commit id:"initial"',
    '---',
    '',
    '# History',
  ].join('\n')
  const updatedGitMd = replaceMermaidGitGraphCodeInMarkdown(flowDiagMd, 'gitGraph\n  commit id:"initial"\n  branch feat\n  commit id:"feat_1"')
  assert.ok(!/^mermaid:/m.test(updatedGitMd), 'must not inject duplicate top-level mermaid: key when flow_diagrams owns gitGraph')
  assert.ok(updatedGitMd.includes('commit id:"feat_1"'), 'must update flow_diagrams gitGraph block in-place')

  // serializeGraphToMermaid & resolveMermaidExportText round-trip:
  const serializedFlow = serializeGraphToMermaid(syncParsed.graphData, { direction: 'LR' })
  assert.ok(serializedFlow.startsWith('flowchart LR'))
  assert.ok(serializedFlow.includes('subgraph cluster_1 ["Stage 1"]'))
  assert.ok(serializedFlow.includes('N1["Start"]'))
  assert.ok(serializedFlow.includes('N1 --> N2'))
  const passthrough = resolveMermaidExportText({ graphData: null, markdownText: plainFileText })
  assert.equal(passthrough, 'flowchart LR\n  A --> B')
})
