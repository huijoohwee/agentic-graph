import React from 'react'
import { sharedCurrentDisplayNameRef } from '@/features/collaboration/p2pCollaborationRuntimeState'
import type { ChangeAuthor } from 'grph-shared/markdown/trackedChanges'

let recording = false
const listeners = new Set<() => void>()

/** One switch for the whole app: while it is on, viewer edits are kept as tracked changes. */
export const setTrackedChangeRecording = (next: boolean): void => {
  if (next === recording) return
  recording = next
  listeners.forEach(listener => listener())
}
export const useTrackedChangeRecording = (): boolean => React.useSyncExternalStore(
  listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
  () => recording,
  () => false,
)
/** The name from live collaboration when there is one. No account or email is read. */
export const readChangeAuthor = (): ChangeAuthor => ({ author: sharedCurrentDisplayNameRef.current.trim() || 'Reviewer', date: new Date().toISOString().replace(/\.\d+Z$/, 'Z') })
