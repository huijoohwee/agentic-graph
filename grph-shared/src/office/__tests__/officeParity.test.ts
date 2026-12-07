import assert from 'node:assert/strict'
import test from 'node:test'

import { strFromU8, unzipSync } from 'fflate'

import {
  buildDocumentArtifactFromMarkdown,
  buildPresentationArtifactFromMarkdown,
  buildSlideDeckSpec,
  buildSpreadsheetArtifactFromMarkdown,
  extractDocumentPreviewFromDocxBytes,
  lintSlideDeck,
  MARKDOWN_DOCUMENT_MIME_TYPE,
  MARKDOWN_PRESENTATION_MIME_TYPE,
  MARKDOWN_SPREADSHEET_MIME_TYPE,
  renderSlideDeckSvg,
  type SlideDeckSpec,
} from '../markdownOfficeArtifacts.js'

const readArchivePart = (files: Record<string, Uint8Array>, path: string): string => {
  const part = files[path]
  assert.ok(part, `expected OOXML part ${path}`)
  return strFromU8(part)
}

test('buildDocumentArtifactFromMarkdown emits deterministic Store-ZIP DOCX with variables, rich runs, tables, and comments', () => {
  const markdown = [
    '---',
    'doc_kind: quarterly_memo',
    '---',
    '# Quarterly Operating Memo — {{Quarter}}',
    '## Revenue Highlights',
    '### Regional Detail',
    '#### Channel Mix',
    '##### Unit Economics',
    '###### Governance Note',
    '',
    'Net revenue reached **{{Revenue}}** with *disciplined* `margin_ops` and ~~legacy overhead~~ & <safe> XML.',
    '',
    '- Direct enterprise growth: **{{GrowthPct}}%**',
    '- Partner contribution steady',
    '1. Approve allocation plan',
    '2. Lock hiring cadence',
    '',
    '> Operating leverage improved across every region.',
    '',
    '```txt',
    'Template literal {{Quarter}} stays uninterpolated inside code fences',
    '```',
    '',
    '| Region | Revenue | Margin |',
    '| :--- | ---: | :---: |',
    '| APAC | {{ApacRevenue}} | 28.0% |',
    '| EMEA | $4,200 | 24.5% |',
    '',
    '| Risk | Mitigation |',
    '| :--- | :--- |',
    '| Supply | Dual source |',
  ].join('\n')

  const input = {
    markdown,
    title: 'Executive Memo & Review',
    variables: {
      Quarter: 'Q3 FY26',
      Revenue: '$12,400',
      GrowthPct: 31.5,
      ApacRevenue: '$8,200',
    },
    comments: [
      { id: 'cmt-1', author: 'Finance Lead', text: 'Verified against ledger & audit trail.' },
      { id: 'cmt-2', author: 'Ops Reviewer', text: 'Confirm APAC hiring timeline.' },
    ],
  }

  const first = buildDocumentArtifactFromMarkdown(input)
  const second = buildDocumentArtifactFromMarkdown(input)

  assert.equal(first.mimeType, MARKDOWN_DOCUMENT_MIME_TYPE)
  assert.equal(first.title, 'Executive Memo & Review')
  assert.deepEqual(first.bytes, second.bytes)
  assert.equal(first.bytes[0], 0x50)
  assert.equal(first.bytes[1], 0x4b)
  const compressionMethod = (first.bytes[8] ?? 0) | ((first.bytes[9] ?? 0) << 8)
  assert.equal(compressionMethod, 0, 'expected Store-ZIP compression method 0')

  assert.equal(first.headingCount, 6)
  assert.equal(first.tableCount, 2)
  assert.equal(first.paragraphCount, 13)

  const files = unzipSync(first.bytes)
  const documentXml = readArchivePart(files, 'word/document.xml')
  const commentsXml = readArchivePart(files, 'word/comments.xml')
  const relsXml = readArchivePart(files, 'word/_rels/document.xml.rels')
  const contentTypesXml = readArchivePart(files, '[Content_Types].xml')

  for (let level = 1; level <= 6; level += 1) {
    assert.match(documentXml, new RegExp(`<w:pStyle w:val="Heading${level}"/>`))
  }
  assert.match(documentXml, /<w:b\/>/)
  assert.match(documentXml, /<w:i\/>/)
  assert.match(documentXml, /<w:strike\/>/)
  assert.match(documentXml, /w:ascii="Consolas"/)
  assert.match(documentXml, /<w:pStyle w:val="ListParagraph"\/>/)
  assert.match(documentXml, /<w:pStyle w:val="Quote"\/>/)
  assert.match(documentXml, /<w:commentRangeStart w:id="0"\/>/)
  assert.match(documentXml, /<w:commentReference w:id="1"\/>/)
  assert.match(commentsXml, /Finance Lead/)
  assert.match(commentsXml, /Verified against ledger &amp; audit trail\./)
  assert.match(relsXml, /relationships\/comments/)
  assert.match(contentTypesXml, /wordprocessingml\.comments\+xml/)

  const preview = extractDocumentPreviewFromDocxBytes(first.bytes)
  assert.equal(preview.title, 'Executive Memo & Review')
  assert.equal(preview.paragraphs.length, first.paragraphCount)
  assert.equal(preview.paragraphs[0], 'Quarterly Operating Memo — Q3 FY26')
  assert.equal(
    preview.paragraphs[6],
    'Net revenue reached $12,400 with disciplined margin_ops and legacy overhead & <safe> XML.',
  )
  assert.equal(preview.paragraphs[7], 'Direct enterprise growth: 31.5%')
  assert.equal(preview.paragraphs[11], 'Operating leverage improved across every region.')
  assert.match(preview.paragraphs[12] || '', /\{\{Quarter\}\} stays uninterpolated/)
  assert.deepEqual(preview.tables, [
    [
      ['Region', 'Revenue', 'Margin'],
      ['APAC', '$8,200', '28.0%'],
      ['EMEA', '$4,200', '24.5%'],
    ],
    [
      ['Risk', 'Mitigation'],
      ['Supply', 'Dual source'],
    ],
  ])
})

test('DOCX builder and reader fail closed on empty markdown or malformed bytes', () => {
  assert.throws(
    () => buildDocumentArtifactFromMarkdown({ markdown: '   \n  ' }),
    /bounded blocks/,
  )
  assert.throws(
    () => extractDocumentPreviewFromDocxBytes(new Uint8Array([1, 2, 3, 4])),
    /PK ZIP signature/,
  )
})

test('three-way OOXML parity across .docx, .xlsx, and .pptx from shared Markdown source', () => {
  const sharedMarkdown = [
    '# Operating Plan Summary',
    '- Revenue target: $24,000',
    '- Gross margin target: 68.5%',
    '',
    '---',
    '',
    '## Quarterly Breakdown',
    '',
    '| Quarter | Revenue | Margin |',
    '| :--- | ---: | ---: |',
    '| Q1 | $11,000 | 67.0% |',
    '| Q2 | $13,000 | 70.0% |',
  ].join('\n')

  const doc = buildDocumentArtifactFromMarkdown({ markdown: sharedMarkdown, title: 'Operating Plan Summary' })
  const sheet = buildSpreadsheetArtifactFromMarkdown({ markdown: sharedMarkdown, sheetName: 'Operating Plan Summary' })
  const deck = buildPresentationArtifactFromMarkdown({ markdown: sharedMarkdown, title: 'Operating Plan Summary' })

  assert.equal(doc.mimeType, MARKDOWN_DOCUMENT_MIME_TYPE)
  assert.equal(sheet.mimeType, MARKDOWN_SPREADSHEET_MIME_TYPE)
  assert.equal(deck.mimeType, MARKDOWN_PRESENTATION_MIME_TYPE)

  const docPreview = extractDocumentPreviewFromDocxBytes(doc.bytes)
  assert.equal(docPreview.title, sheet.sheetName)
  assert.equal(docPreview.title, deck.title)
  assert.equal(deck.slides[0]?.title, 'Operating Plan Summary')
  assert.equal(deck.slides[1]?.title, 'Quarterly Breakdown')
  assert.ok(docPreview.paragraphs.includes('Operating Plan Summary'))
  assert.ok(docPreview.paragraphs.includes('Quarterly Breakdown'))
  assert.deepEqual(docPreview.tables[0], [
    sheet.table.columns,
    ...sheet.table.rows,
  ])
})

test('buildSlideDeckSpec constructs all 5 slide layouts, interpolates variables, and passes lintSlideDeck cleanly', () => {
  const markdown = [
    '# Annual Strategy Review',
    'Prepared for {{Audience}}',
    '> Confidential board readout',
    '<!-- notes: Open with execution milestones. -->',
    '---',
    '<!-- layout: metrics-grid -->',
    '## Key Performance Metrics',
    '- **Net Revenue**: {{NetRevenue}}',
    '- **Gross Margin**: 71.2%',
    '- **Retention**: 116%',
    '- **Payback**: 9 months',
    'Notes: Highlight retention expansion.',
    '---',
    '<!-- layout: two-column -->',
    '## Core Priorities',
    '- Automate multi-sheet reconciliation',
    '- Enforce deterministic exports',
    '<!-- column -->',
    '- Ship layout verification gates',
    '- Maintain offline byte discipline',
    '---',
    '## Regional Table',
    '| Segment | Bookings | Share |',
    '| :--- | ---: | ---: |',
    '| Enterprise | $9,400 | 64% |',
    '| Mid-Market | $5,300 | 36% |',
    '- Strong enterprise mix in H2',
    '---',
    '## Execution Roadmap',
    '- Finalize schema contracts',
    '- Complete cross-suite verification',
    '- Publish release candidate',
  ].join('\n')

  const spec = buildSlideDeckSpec(markdown, {
    variables: {
      Audience: 'Executive Committee',
      NetRevenue: '$14.7M',
    },
  })

  assert.equal(spec.stageWidth, 960)
  assert.equal(spec.stageHeight, 540)
  assert.equal(spec.slides.length, 5)
  assert.deepEqual(
    spec.slides.map(slide => slide.layout),
    ['title', 'metrics-grid', 'two-column', 'table-spotlight', 'content'],
  )
  assert.equal(spec.slides[0]?.speakerNotes, 'Open with execution milestones.')
  assert.equal(spec.slides[1]?.speakerNotes, 'Highlight retention expansion.')
  assert.ok(spec.slides[0]?.elements.some(el => el.text.includes('Executive Committee')))
  assert.ok(spec.slides[0]?.elements.some(el => el.kind === 'note'))
  assert.equal(spec.slides[1]?.elements.filter(el => el.kind === 'metric').length, 4)
  assert.ok(spec.slides[1]?.elements.some(el => el.text.includes('$14.7M')))
  assert.equal(spec.slides[2]?.elements.filter(el => el.kind === 'body').length, 2)
  assert.ok(spec.slides[3]?.elements.some(el => el.kind === 'table'))

  const lint = lintSlideDeck(spec)
  assert.equal(lint.ok, true, `expected zero lint findings, got: ${JSON.stringify(lint.findings)}`)
  assert.deepEqual(lint.findings, [])
})

test('lintSlideDeck detects off_stage, element_overlap, text_overflow, dense_bullets, and empty_slide', () => {
  const emptySpec = buildSlideDeckSpec('   ')
  const emptyLint = lintSlideDeck(emptySpec)
  assert.equal(emptyLint.ok, false)
  assert.ok(emptyLint.findings.some(f => f.code === 'empty_slide'))

  const denseMarkdown = [
    '# Overloaded Slide',
    '- Bullet 1',
    '- Bullet 2',
    '- Bullet 3',
    '- Bullet 4',
    '- Bullet 5',
    '- Bullet 6',
    '- Bullet 7',
    '- Bullet 8',
  ].join('\n')
  const denseLint = lintSlideDeck(buildSlideDeckSpec(denseMarkdown))
  assert.equal(denseLint.ok, false)
  assert.ok(denseLint.findings.some(f => f.code === 'dense_bullets' && f.slideIndex === 0))

  const syntheticDeck: SlideDeckSpec = {
    stageWidth: 960,
    stageHeight: 540,
    slides: [
      {
        index: 0,
        id: 'slide-1',
        layout: 'content',
        title: 'Synthetic Defect Matrix',
        speakerNotes: '',
        elements: [
          {
            id: 'off-stage-box',
            kind: 'heading',
            x: 820,
            y: 24,
            width: 200,
            height: 60,
            text: 'Clipped Heading',
            fontSize: 28,
          },
          {
            id: 'overlap-a',
            kind: 'body',
            x: 60,
            y: 140,
            width: 300,
            height: 120,
            text: '• First box',
            fontSize: 18,
          },
          {
            id: 'overlap-b',
            kind: 'body',
            x: 350,
            y: 150,
            width: 300,
            height: 120,
            text: '• Intersects overlap-a by 10px horizontally',
            fontSize: 18,
          },
          {
            id: 'kissing-edge-ok',
            kind: 'metric',
            x: 649,
            y: 150,
            width: 200,
            height: 120,
            text: '1px boundary touch allowed',
            fontSize: 16,
          },
          {
            id: 'overflow-box',
            kind: 'body',
            x: 60,
            y: 320,
            width: 220,
            height: 36,
            text: 'This paragraph is deliberately far too long to fit inside a tiny thirty-six pixel tall container without overflowing vertically.',
            fontSize: 18,
          },
        ],
      },
      {
        index: 1,
        id: 'slide-2',
        layout: 'content',
        title: '',
        speakerNotes: 'Speaker note only',
        elements: [
          {
            id: 'footer-note-only',
            kind: 'note',
            x: 56,
            y: 440,
            width: 400,
            height: 48,
            text: 'Non-content annotation',
            fontSize: 14,
          },
        ],
      },
    ],
  }

  const report = lintSlideDeck(syntheticDeck)
  assert.equal(report.ok, false)
  const codes = new Set(report.findings.map(finding => finding.code))
  assert.ok(codes.has('off_stage'))
  assert.ok(codes.has('element_overlap'))
  assert.ok(codes.has('text_overflow'))
  assert.ok(codes.has('empty_slide'))
  assert.equal(
    report.findings.some(f => f.code === 'element_overlap' && f.elementId === 'kissing-edge-ok'),
    false,
    '1px boundary touch must not be flagged as element_overlap',
  )
})

test('renderSlideDeckSvg emits CSP-safe SVG with CSS custom properties and zero hardcoded hex colors', () => {
  const deck = buildSlideDeckSpec([
    '# Resilient Architecture & Proof',
    '| Layer | Status |',
    '| :--- | :--- |',
    '| Compute | Ready <script>alert(1)</script> |',
  ].join('\n'))

  const svg = renderSlideDeckSvg(deck, 0)
  assert.match(svg, /^<svg\s[^>]*viewBox="0 0 960 540"/)
  assert.match(svg, /var\(--agentic-panel-background,\s*Canvas\)/)
  assert.match(svg, /var\(--agentic-panel-foreground,\s*CanvasText\)/)
  assert.doesNotMatch(svg, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(svg, /<style[\s>]/i)
  assert.doesNotMatch(svg, /\bstyle=/i)
  assert.doesNotMatch(svg, /<script[\s>]/i)
  assert.match(svg, /Resilient Architecture &amp; Proof/)
  assert.match(svg, /Ready &lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(svg, /1 \/ 1/)
})
