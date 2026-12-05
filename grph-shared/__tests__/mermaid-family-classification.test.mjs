import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeMermaidCodeForRuntime,
  readMermaidDiagramKind,
  splitMermaidDiagrams,
} from '../dist/markdown/mermaidInput.js'
import { splitMermaidIntoDiagrams } from '../dist/markdown/mermaidBlocks.js'

test('readMermaidDiagramKind classifies all Mermaid 12.2 and custom diagram families', () => {
  const cases = [
    ['flowchart LR\n  A --> B', 'flowchart'],
    ['graph TD\n  A --> B', 'flowchart'],
    ['sequenceDiagram\n  A->>B: ping', 'sequence'],
    ['gitGraph\n  commit id:"c1"', 'gitgraph'],
    ['gantt\n  title Plan', 'gantt'],
    ['timeline\n  title History', 'timeline'],
    ['architecture-beta\n  group api[API]', 'architecture'],
    ['eventmodeling\n  tf 01 cmd CreateOrder', 'eventmodeling'],
    ['erDiagram\n  USER ||--o{ ORDER : places', 'er'],
    ['classDiagram\n  Animal <|-- Duck', 'class'],
    ['stateDiagram-v2\n  [*] --> Active', 'state'],
    ['stateDiagram\n  [*] --> Idle', 'state'],
    ['mindmap\n  root((Central))', 'mindmap'],
    ['pie title Pets\n  "Dogs" : 42', 'pie'],
    ['journey\n  title Checkout', 'journey'],
    ['quadrantChart\n  title Matrix', 'quadrant'],
    ['xychart-beta\n  title Revenue', 'xychart'],
    ['C4Context\n  title Context', 'c4'],
    ['requirementDiagram\n  requirement req1 {}', 'requirement'],
    ['sankey-beta\n  A,B,10', 'sankey'],
    ['kanban\n  Todo', 'kanban'],
    ['packet-beta\n  0-7: "Header"', 'packet'],
    ['block-beta\n  columns 2', 'block'],
  ]
  for (const [code, expected] of cases) {
    assert.equal(readMermaidDiagramKind(code), expected, `expected ${expected} for ${code}`)
    const withPreamble = `---\ntitle: Sample\n---\n%%{init: {"theme": "base"}}%%\n${code}`
    assert.equal(readMermaidDiagramKind(withPreamble), expected, `expected ${expected} with frontmatter/init`)
  }
})

test('splitMermaidDiagrams and splitMermaidIntoDiagrams split multi-family blocks', () => {
  const multi = [
    'erDiagram',
    '  USER ||--o{ ORDER : places',
    'architecture-beta',
    '  service api(server)[API]',
    'eventmodeling',
    '  tf 01 evt OrderPlaced',
  ].join('\n')
  const slices = splitMermaidDiagrams(multi)
  assert.deepEqual(slices.map(s => s.kind), ['er', 'architecture', 'eventmodeling'])
  const blocks = splitMermaidIntoDiagrams(multi)
  assert.equal(blocks.length, 3)
})

test('normalizeMermaidCodeForRuntime only rewrites flowchart arrow spacing', () => {
  const stateCode = 'stateDiagram-v2\n  [*] --> Idle : boot'
  assert.equal(normalizeMermaidCodeForRuntime(stateCode), stateCode)
  const erCode = 'erDiagram\n  USER ||--o{ ORDER : places'
  assert.equal(normalizeMermaidCodeForRuntime(erCode), erCode)
  const flowCode = 'flowchart LR\n  A -- yes --> B'
  assert.equal(normalizeMermaidCodeForRuntime(flowCode), 'flowchart LR\n  A-->|yes|B')
})
