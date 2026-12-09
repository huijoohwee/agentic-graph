import {
  MARKDOWN_IMAGE_OCR_END,
  MARKDOWN_IMAGE_OCR_START,
  addBrowserOcrToMarkdownImages,
} from '@/lib/ocr/markdownImageOcr'
import {
  assertWorkspaceRefreshBaseline,
  buildWorkspaceRefreshImportState,
} from '@/features/markdown-workspace/workspaceImport/refreshReceipt'
import { importContentDigest } from '@/features/workspace-fs/sourceIndex'

export async function testMarkdownImageOcrIsAdditiveAndIdempotent(): Promise<void> {
  const markdown = [
    '# Owner title',
    '',
    '![Slide](https://example.test/slide.png)',
    '',
    'Owner notes stay intact.',
    '',
    '```md',
    '![Code sample](https://example.test/code.png)',
    '```',
    '',
  ].join('\n')
  let calls = 0
  const first = await addBrowserOcrToMarkdownImages(markdown, {
    recognize: async () => {
      calls += 1
      return { text: 'First line\nSecond line', markdown: '' }
    },
  })
  if (calls !== 1 || first.processed !== 1 || first.failed.length) throw new Error('Expected one raster image to be processed')
  if (!first.text.includes('![Slide](https://example.test/slide.png)')) throw new Error('Expected the source image to be retained')
  if (!first.text.includes('Owner notes stay intact.')) throw new Error('Expected owner-authored text to be preserved')
  if (!first.text.includes(MARKDOWN_IMAGE_OCR_START) || !first.text.includes(MARKDOWN_IMAGE_OCR_END)) throw new Error('Expected additive OCR markers')
  if (!first.text.includes('```text\nFirst line\nSecond line\n```')) throw new Error('Expected OCR text to preserve line breaks')
  if (first.text.split(MARKDOWN_IMAGE_OCR_START).length !== 2) throw new Error('Expected code-fenced images to be ignored')

  const second = await addBrowserOcrToMarkdownImages(first.text, {
    recognize: async () => {
      calls += 1
      return { text: 'Duplicate', markdown: '' }
    },
  })
  if (calls !== 1 || second.processed !== 0 || second.text !== first.text) throw new Error('Expected repeated OCR insertion to be idempotent')
}

export async function testMarkdownImageOcrPreservesExistingExtraction(): Promise<void> {
  const markdown = [
    '![Slide](/slide.jpg)',
    '',
    MARKDOWN_IMAGE_OCR_START,
    '**Image text (local OCR)**',
    '',
    'Owner-corrected extraction',
    MARKDOWN_IMAGE_OCR_END,
    '',
    'Trailing owner note',
    '',
  ].join('\n')
  const result = await addBrowserOcrToMarkdownImages(markdown, {
    recognize: async () => { throw new Error('Existing OCR must not be replaced') },
  })
  if (result.processed !== 0 || result.text !== markdown) throw new Error('Expected existing OCR and owner corrections to remain untouched')
}

export async function testWorkspaceRefreshReceiptProtectsOwnerEdits(): Promise<void> {
  const previousText = 'generated baseline'
  const outputDigest = await importContentDigest(previousText)
  const source = {
    kind: 'url' as const,
    url: 'https://example.test/page',
    importState: {
      identity: 'url:https://example.test/page',
      outputDigest,
      checkedAt: 1,
      status: 'imported' as const,
    },
  }
  await assertWorkspaceRefreshBaseline(source, previousText)
  let rejected = false
  try {
    await assertWorkspaceRefreshBaseline(source, `${previousText}\nOwner edit`)
  } catch (error) {
    rejected = /edited locally.*preserved/.test(String((error as { message?: unknown })?.message ?? error))
  }
  if (!rejected) throw new Error('Expected refresh to fail closed when owner edits differ from the receipt')

  const nextText = 'refreshed baseline'
  const state = await buildWorkspaceRefreshImportState({
    previousState: source.importState,
    sourceUrl: source.url,
    text: nextText,
    previousText,
    checkedAt: 2,
  })
  if (state.outputDigest !== await importContentDigest(nextText)) throw new Error('Expected refreshed receipt to hash the saved output')
  if (state.checkedAt !== 2 || state.status !== 'imported' || state.identity !== source.importState.identity) throw new Error('Expected refreshed receipt metadata to be retained')
}
