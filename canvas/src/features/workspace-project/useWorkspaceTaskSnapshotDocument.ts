import React from 'react'
import { loadWorkspaceTaskSnapshot } from './workspaceTaskSnapshotClient'

/** The JSON pane projects the exact native task snapshot, without a second schema. */
export function useWorkspaceTaskSnapshotDocument(enabled: boolean) {
  const [document, setDocument] = React.useState('')
  React.useEffect(() => {
    let active = true
    setDocument('')
    if (enabled) void loadWorkspaceTaskSnapshot().then(({ snapshot }) => {
      if (active) setDocument(snapshot.document)
    }).catch(() => { /* The dashboard reports owner availability. */ })
    return () => { active = false }
  }, [enabled])
  return document
}
