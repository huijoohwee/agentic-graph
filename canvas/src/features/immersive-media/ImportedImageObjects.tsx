import React from 'react'
import { setImportedImageObjects, type ImportedImageChoice } from './importedImageChoiceRuntime'

const FIND_OBJECTS_TIMEOUT_MS = 180_000
const button = 'App-toolbar__btn min-h-11'
const percent = (value: number) => `${Math.round(value * 100)}%`

/** Finds objects on request and shows them for review before they become storyboard cards. */
export default function ImportedImageObjects({ choice }: { choice: ImportedImageChoice }) {
  const [job, setJob] = React.useState<AbortController | null>(null)
  const [status, setStatus] = React.useState('')
  const jobRef = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => jobRef.current?.abort(), [])
  const find = async () => {
    const next = jobRef.current = new AbortController()
    setJob(next)
    setStatus('Finding objects… The first time can take a minute while the model downloads.')
    try {
      const { findStrybldrImageObjects } = await import('@/features/strybldr/strybldrLocalVision')
      const { elements, poseError } = await findStrybldrImageObjects({ sourceUrl: choice.mediaUrl, sourceUnitId: choice.sourceUnit.id,
        signal: AbortSignal.any([next.signal, AbortSignal.timeout(FIND_OBJECTS_TIMEOUT_MS)]) })
      next.signal.throwIfAborted()
      if (elements.length) setImportedImageObjects(choice.sourceUnit, elements)
      setStatus(!elements.length ? 'No objects found in this image.'
        : `${elements.length} found. Create a storyboard to make a card for each.${poseError ? ` Posture is unavailable: ${poseError}` : ''}`)
    } catch (error) {
      if (next.signal.aborted) setStatus('Search cancelled.')
      else setStatus((error as Error)?.name === 'TimeoutError'
        ? 'Finding objects took too long. Check your connection and try again.'
        : `Objects could not be found: ${String((error as Error)?.message || error)}`)
    } finally {
      if (jobRef.current === next) { jobRef.current = null; setJob(null) }
    }
  }
  const found = choice.objects.filter(item => item.sourceBox)
  return <section className="grid gap-1" aria-label="Objects in this image">
    <button type="button" className={button} disabled={!!job} onClick={() => void find()}>{job ? 'Finding objects…' : 'Find objects'}</button>
    {job ? <button type="button" className={button} onClick={() => job.abort()}>Cancel search</button> : null}
    {found.length ? <>
      <div className="relative">
        <img src={choice.mediaUrl} alt="Objects found in this image" className="block w-full" />
        {found.map(({ id, sourceBox }, index) => <span key={id} className="pointer-events-none absolute border-2 border-cyan-400 text-white"
          style={{ left: percent(sourceBox!.xmin), top: percent(sourceBox!.ymin),
            width: percent(sourceBox!.xmax - sourceBox!.xmin), height: percent(sourceBox!.ymax - sourceBox!.ymin) }}>
          <span className="bg-black/80 px-1">{index + 1}</span></span>)}
      </div>
      <ol className="m-0 max-h-48 list-decimal overflow-auto pl-5">
        {found.map(item => <li key={item.id}>{item.label} · {percent(item.confidence)}{item.evidenceKind === 'local-human-geometry' ? ` · ${item.summary}` : ''}</li>)}
      </ol>
    </> : null}
    {status ? <output role="status">{status}</output> : null}
    <span>Runs on this device; your image is not uploaded. First use downloads a 43 MB model from huggingface.co. It can miss or mislabel objects.</span>
  </section>
}
