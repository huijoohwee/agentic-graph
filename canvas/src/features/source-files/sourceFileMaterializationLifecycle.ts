import type { SourceFile } from '@/hooks/store/types'
import { matchesMarkdownDocumentPath } from 'grph-shared/markdown/documentPath'
import { areSourceFileRecordsEqual, hasMaterializationDocumentDrifted } from '@/features/source-files/sourceFileParsedState'

/** Allows only appended, distinct records after a document-owned lifecycle operation. */
export function hasOnlySafeSourceFileAdditions(args: {
  before: SourceFile[]
  current: SourceFile[]
  allowUnrelatedAdditions: boolean
}): boolean {
  const { before, current, allowUnrelatedAdditions } = args
  if (current.length < before.length || (!allowUnrelatedAdditions && current.length !== before.length)) return false
  for (let index = 0; index < before.length; index += 1) {
    const previous = before[index]
    const latest = current[index]
    if (!previous || !latest || !areSourceFileRecordsEqual(previous, latest)) return false
  }
  const knownIds = new Set(before.map(file => file.id))
  const knownPaths = new Set(before.map(file => String(file.source?.path || '')).filter(Boolean))
  for (let index = before.length; index < current.length; index += 1) {
    const added = current[index]
    const path = String(added?.source?.path || '')
    if (!added?.id || knownIds.has(added.id) || (path && knownPaths.has(path))) return false
    knownIds.add(added.id)
    if (path) knownPaths.add(path)
  }
  return true
}

type DiscoverySnapshot = { sourceFiles: SourceFile[]; markdownDocumentName?: string | null; markdownDocumentText?: string | null }

/**
 * Returns the requested file when an inventory refresh found it during its own passive open, and changed nothing else.
 * The refresh keeps the list sorted, so the new record can be at any position.
 */
export function readDiscoveredActiveSource(args: {
  applyToGraph?: boolean
  activePath: string | null
  activeSourcePath: string
  requestedSourceFiles: SourceFile[]
  initial: DiscoverySnapshot
  current: DiscoverySnapshot
}): SourceFile | null {
  const { activePath, activeSourcePath, requestedSourceFiles: before, initial, current } = args
  if (args.applyToGraph === true || !activePath || current.sourceFiles.length !== before.length + 1) return null
  // An open or unnamed draft keeps its authority.
  const priorName = String(initial.markdownDocumentName || '').trim()
  if (priorName ? matchesMarkdownDocumentPath(activePath, priorName) : !!initial.markdownDocumentText) return null
  const active = current.sourceFiles.filter(file => file.source?.path === activeSourcePath)
  const peers = current.sourceFiles.filter(file => file.source?.path !== activeSourcePath)
  if (active.length !== 1 || !active[0]!.id || typeof active[0]!.text !== 'string'
    || peers.some(file => file.id === active[0]!.id)
    || peers.some((file, index) => !areSourceFileRecordsEqual(before[index], file))
    || hasMaterializationDocumentDrifted(activePath, initial, current, active[0]!.text)) return null
  return active[0]!
}
