import {
  readLaunchImportResultToastKind,
  summarizeLaunchImportResultMessage,
} from '@/features/toolbar/launchDropdownFallbacks'

export async function testLaunchDropdownImportFallbackSummaryAvoidsZeroFileSuccessText() {
  const completed = summarizeLaunchImportResultMessage({ createdPaths: [], removedPaths: [] })
  if (completed !== 'Import completed') {
    throw new Error('expected zero-created import summary to avoid misleading success count, got ' + JSON.stringify(completed))
  }

  const detailed = summarizeLaunchImportResultMessage({
    createdPaths: [],
    removedPaths: [],
    skipped: [{}],
    failed: [{ name: 'evidence.pdf', error: 'PDF import failed' }, { name: 'second.pdf', error: 'HTTP 500' }],
  })
  if (detailed !== 'Import failed: evidence.pdf — PDF import failed (skipped 1, failed 2)') {
    throw new Error('expected zero-created failures to surface the first failure detail, got ' + JSON.stringify(detailed))
  }

  const imported = summarizeLaunchImportResultMessage({
    createdPaths: ['/imported.md'],
    removedPaths: [],
    skipped: [{}],
  })
  if (imported !== 'Imported 1 file(s) (skipped 1)') {
    throw new Error('expected import summary to report created file count with details, got ' + JSON.stringify(imported))
  }

  const failedKind = readLaunchImportResultToastKind({
    createdPaths: [],
    removedPaths: [],
    failed: [{ name: 'evidence.pdf', error: 'PDF import failed' }],
  })
  if (failedKind !== 'error') throw new Error('expected zero-created failed import toast to be error')

  const skippedKind = readLaunchImportResultToastKind({
    createdPaths: [],
    removedPaths: [],
    skipped: [{}],
  })
  if (skippedKind !== 'warning') throw new Error('expected zero-created skipped import toast to be warning')

  const importedKind = readLaunchImportResultToastKind({
    createdPaths: ['/imported.md'],
    removedPaths: [],
    failed: [{}],
  })
  if (importedKind !== 'success') throw new Error('expected created import toast to remain success')
}
