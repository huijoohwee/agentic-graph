import { ActionButton } from 'agentic-design-system/react/panels'
import { HardDrive } from 'lucide-react'
import { KeyTypeValueStaticRow } from 'grph-shared/react/keyTypeValueRow'
import React from 'react'
import { useCanvasKeyTypeValueStaticRowProps } from '@/features/panels/ui/canvasKeyTypeValueRuntime'
import { listConnectedStorage, runConnectedStorageSync, type ConnectedStorage } from '@/features/source-files/connectedStorageSync'
import { buildSettingsRowAnchorId } from './settingsRowAnchor'

/** Google Drive and OneDrive, once the storage Worker has an account for them. */
export function ConnectedStorageSettingsRow({ enabled, prefix }: { enabled: boolean; prefix: string }) {
  const staticRowProps = useCanvasKeyTypeValueStaticRowProps('default')
  const [storages, setStorages] = React.useState<ConnectedStorage[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [status, setStatus] = React.useState('')

  React.useEffect(() => {
    let current = true
    if (!enabled) { setStorages([]); return }
    setStorages(null)
    void listConnectedStorage().catch(() => []).then(found => { if (current) setStorages(found) })
    return () => { current = false }
  }, [enabled])

  const run = async (storage: ConnectedStorage, preview: boolean) => {
    if (busy) return
    setBusy(true)
    setStatus(`${preview ? 'Comparing with' : 'Syncing with'} ${storage.label}…`)
    try {
      const summary = await runConnectedStorageSync({ providerId: storage.providerId, prefix, preview })
      const names = [...summary.kept, ...summary.failed].slice(0, 5)
      setStatus(`${storage.label}: ${summary.message}${names.length ? ` ${names.join(', ')}` : ''}`)
    } catch {
      setStatus(`${storage.label}: sync is unavailable. Check the connection and sign-in, then try again. Nothing was deleted.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li>
      <KeyTypeValueStaticRow {...staticRowProps}
        id={buildSettingsRowAnchorId('document-storage-sync-row', 'connected-storage')}
        keyNode="Google Drive / OneDrive"
        typeNode={<HardDrive className="h-4 w-4" aria-hidden="true" />}
        valueNode={(
          <section className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            {storages?.map(storage => (
              <span key={storage.providerId} className="flex flex-wrap items-center gap-1">
                <span>{storage.label}</span>
                <ActionButton disabled={busy} aria-label={`Preview sync with ${storage.label}`} onClick={() => { void run(storage, true) }}>Preview</ActionButton>
                <ActionButton tone="primary" disabled={busy} aria-label={`Sync with ${storage.label}`} onClick={() => { void run(storage, false) }}>Sync</ActionButton>
              </span>
            ))}
            {storages?.length === 0 && <span>{enabled ? 'No account is connected on this storage Worker.' : 'Go online and sign in to use connected storage.'}</span>}
            {storages === null && <span>Checking…</span>}
            <small className="basis-full">Syncs Markdown and Python files in the transfer path above, both ways. If both sides changed, both versions are kept. Nothing is deleted.</small>
            <span role="status" className="basis-full break-words">{status}</span>
          </section>
        )}
        align="start"
      />
    </li>
  )
}
