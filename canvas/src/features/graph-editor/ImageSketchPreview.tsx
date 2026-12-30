import React from 'react'
import { SemanticSelect } from '@/lib/ui/SemanticSelect'
import { connectAll, projectReview, type Draft, type LinkChoice, type SketchReview } from './imageSketch'
import { similarRegions } from './imageSketchFigures'
import type { Region } from './imageSketchTrace'
import { useSketchViewport, type ViewBox } from './useSketchViewport'

type Props = {
  draft: Draft
  review: SketchReview
  update: (review: SketchReview) => void
  selected: number
  select: (i: number) => void
  busy: boolean
}

export const sketchButton = 'min-h-10 max-w-full rounded-md border border-[var(--kg-border)] px-3 disabled:opacity-50 aria-pressed:border-[var(--kg-accent)] aria-pressed:bg-[var(--kg-accent-soft-bg)]'
const accent = 'var(--kg-accent)'
const regionGroups = [['Panels', 'Frame'], ['Shapes', 'Box', 'Oval', 'Diamond'], ['Arrows', 'Arrow'], ['Text and ink', 'Ink'], ['Lines', 'Line'], ['Colors', 'Color']]

function focusBox(items: Region[], width: number, height: number) {
  const x = Math.max(0, Math.min(...items.map(r => r.x)) - 24)
  const y = Math.max(0, Math.min(...items.map(r => r.y)) - 24)
  const right = Math.min(width, Math.max(...items.map(r => r.x + r.w)) + 24)
  const bottom = Math.min(height, Math.max(...items.map(r => r.y + r.h)) + 24)
  return [x, y, right - x, bottom - y] as ViewBox
}

// Meet the borders of the endpoint boxes. Final routing belongs to the graph renderer.
function border(a: Region, b: Region) {
  const x = a.x + a.w / 2, y = a.y + a.h / 2
  const dx = b.x + b.w / 2 - x, dy = b.y + b.h / 2 - y
  const scale = Math.max(2 * Math.abs(dx) / a.w, 2 * Math.abs(dy) / a.h, 1)
  return { x: x + dx / scale, y: y + dy / scale }
}

export function ImageSketchPreview({ draft, review, update, selected, select, busy }: Props) {
  const [original, setOriginal] = React.useState(false)
  const [focus, setFocus] = React.useState(false)
  const source = React.useRef<HTMLCanvasElement>(null)
  const surface = React.useRef<SVGSVGElement>(null)
  const marker = React.useId()
  const { trace, canvas } = draft
  const { regions, arrows, width, height } = trace
  const { labels, links, excluded } = review
  const plan = React.useMemo(() => projectReview(trace, review), [trace, review])
  // Panels, shapes and arrows carry meaning. Offer bulk exclusion for loose ink and color only.
  const similar = React.useMemo(() => ['Ink', 'Line', 'Color'].includes(trace.regions[selected].kind)
    ? similarRegions(trace, selected).filter(i => !excluded.has(i)) : [], [trace, selected, excluded])
  const allLive = arrows.length > 0 && arrows.every(a => links.get(a.region)?.mode === 'live')
  const name = (i: number) => labels.get(i)?.trim() || regions[i].label
  const current = regions[selected]
  const arrowIndex = arrows.findIndex(a => a.region === selected)
  const arrow = arrows[arrowIndex]
  const choice = arrow && (links.get(selected) ?? { mode: 'linked', from: arrow.from, to: arrow.to })
  const endpoints = choice && choice.mode !== 'ink' ? [choice.from, choice.to] : []
  const suspended = endpoints.some(i => excluded.has(i))
  const view = useSketchViewport(surface, width, height, focus
    ? focusBox([current, ...endpoints.map(i => regions[i])], width, height)
    : [0, 0, width, height])
  const [x, y, w, h] = view.box
  React.useLayoutEffect(() => {
    if (!original) return
    source.current?.getContext('2d')?.drawImage(canvas, x, y, w, h, 0, 0, w, h)
  }, [original, canvas, x, y, w, h])

  function changeLink(next: LinkChoice) {
    update({ ...review, links: new Map(links).set(selected, next) })
  }
  function toggleRegion() {
    const next = new Set(excluded)
    if (!next.delete(selected)) next.add(selected)
    update({ ...review, excluded: next })
  }
  const control = sketchButton + ' min-w-0 bg-[var(--kg-panel-bg)]'
  const ordered = React.useMemo(() => [...regions.keys()].sort((a, b) =>
    Number(regions[b].kind === 'Color') - Number(regions[a].kind === 'Color') ||
    regions[b].w * regions[b].h - regions[a].w * regions[a].h), [regions])
  const option = (i: number) => <option key={i} value={i}>{i + 1} · {name(i)}{excluded.has(i) ? ' (excluded)' : ''}</option>
  return <>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex items-center gap-2"><input type="checkbox" checked={review.combine} disabled={busy}
        onChange={e => update({ ...review, combine: e.target.checked })} /> Combine shapes with their contents</label>
      {trace.background && <label className="flex items-center gap-2"><input type="checkbox" checked={review.background} disabled={busy}
        onChange={e => update({ ...review, background: e.target.checked })} /> Preserve image background</label>}
      {arrows.length > 0 && <label className="flex items-center gap-2"><input type="checkbox" checked={allLive} disabled={busy}
        onChange={e => update(connectAll(trace, review, e.target.checked))} /> Connect all arrows</label>}
    </div>
    <div className="grid gap-2">
      <p aria-live="polite">{plan.nodes.size} editable figures · {plan.edges.length} links{excluded.size ? ' · ' + excluded.size + ' regions excluded' : ''}</p>
      <div className="flex flex-wrap gap-1">
        <button className={sketchButton} aria-pressed={original} onClick={() => setOriginal(!original)}>Original</button>
        <button className={sketchButton} aria-label="Zoom out" disabled={!view.zoomed} onClick={() => view.zoomBy(1 / 1.5)}>−</button>
        <button className={sketchButton} aria-label="Zoom in" onClick={() => view.zoomBy(1.5)}>+</button>
        <button className={sketchButton} disabled={!view.zoomed && !focus} onClick={() => { view.reset(); setFocus(false) }}>Fit</button>
        <button className={sketchButton} aria-pressed={focus} onClick={() => { view.reset(); setFocus(!focus) }}>Focus selection</button>
        {arrows.length > 0 && <button className={sketchButton} onClick={() => {
          select(arrows[(arrowIndex + 1) % arrows.length].region)
          view.reset()
          setFocus(true)
        }}>{arrow ? 'Next arrow' : 'Review arrows'} ({arrowIndex >= 0 ? (arrowIndex + 1) + '/' : ''}{arrows.length})</button>}
      </div>
    </div>
    <div className="relative h-[48dvh] overflow-hidden rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas-bg)]">
      {original && <canvas aria-label="Original image" ref={source} width={w} height={h} className="absolute inset-0 h-full w-full object-contain" />}
      <svg ref={surface} className={'absolute inset-0 h-full w-full' + (view.zoomed ? ' touch-none cursor-grab active:cursor-grabbing' : '')} viewBox={[x, y, w, h].join(' ')}
        role="group" aria-label="Sketch preview" onClickCapture={e => { if (view.wasDragged()) e.stopPropagation() }}>
        <defs><marker id={marker} viewBox="0 0 8 8" markerWidth="5" markerHeight="5" refX="8" refY="4" orient="auto">
          <path d="M0 0L8 4L0 8Z" fill={accent} />
        </marker></defs>
        {!original && review.background && trace.background && <rect x={0} y={0} width={width} height={height} fill={trace.background} />}
        {ordered.map(i => {
          const r = regions[i]
          if (!original && !plan.drawn.has(i)) return null
          return <g key={i} onClick={() => select(i)} className="cursor-pointer">
            <title>{name(i)}</title>
            <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="transparent" />
            {!original && <g transform={'translate(' + r.x + ' ' + r.y + ') scale(' + r.w / 120 + ' ' + r.h / 100 + ')'}>
              {r.marks.map((m, k) => <path key={k} d={m.d} fill={m.fill} />)}
            </g>}
          </g>
        })}
        {!original && plan.edges.map(({ from, to, mode, region }) => {
          if (mode !== 'live') return null
          const a = border(regions[from], regions[to]), b = border(regions[to], regions[from])
          return <line key={region} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={accent}
            strokeWidth={Math.max(1.5, w / 350)} markerEnd={'url(#' + marker + ')'}
            className="cursor-pointer" onClick={() => select(region)}><title>{name(from)} → {name(to)}</title></line>
        })}
        {[selected, ...endpoints].map(i => {
          const r = regions[i]
          return <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} pointerEvents="none"
            fill={i === selected ? 'var(--kg-accent-soft-bg)' : 'none'} stroke={accent} strokeWidth="2"
            vectorEffect="non-scaling-stroke" strokeDasharray={excluded.has(i) ? '4 3' : undefined} />
        })}
      </svg>
    </div>
    <div className="flex flex-wrap gap-2">
      <SemanticSelect className="basis-48" aria-label="Region" value={selected} onValueChange={value => select(Number(value))}>
        {regionGroups.map(([label, ...kinds]) => {
          const members = [...regions.keys()].filter(i => kinds.includes(regions[i].kind))
          return members.length > 0 && <optgroup key={label} label={label}>{members.map(option)}</optgroup>
        })}
      </SemanticSelect>
      <input className={control + ' flex-1 basis-40'} aria-label="Editable region label" maxLength={100} placeholder={current.label}
        disabled={busy || excluded.has(selected)} value={labels.get(selected) || ''}
        onChange={e => update({ ...review, labels: new Map(labels).set(selected, e.target.value) })} />
      <button className={sketchButton} disabled={busy} onClick={toggleRegion}>{excluded.has(selected) ? 'Restore region' : 'Exclude region'}</button>
      {!excluded.has(selected) && similar.length > 1 && <button className={sketchButton} disabled={busy} title="Exclude regions of the same kind and color, such as a watermark"
        onClick={() => update({ ...review, excluded: new Set([...excluded, ...similar]) })}>Exclude {similar.length} similar</button>}
      {!!excluded.size && <button className={sketchButton} disabled={busy} onClick={() => update({ ...review, excluded: new Set() })}>Restore all</button>}
    </div>
    {choice && !excluded.has(selected) ? <>
      <div className="flex flex-wrap items-center gap-2">
        <SemanticSelect className="basis-40" aria-label="Arrow treatment" disabled={busy} value={choice.mode}
          onValueChange={mode => changeLink({ mode: mode as LinkChoice['mode'], from: arrow.from, to: arrow.to })}>
          <option value="linked">Ink with link</option>
          <option value="ink">Ink only</option>
          <option value="live">Live connector</option>
        </SemanticSelect>
        {choice.mode !== 'ink' && <>
          {(['from', 'to'] as const).map(side => <label key={side} className="flex min-w-0 flex-1 basis-32 items-center gap-1">
            {side === 'from' ? 'From' : 'To'}
            <SemanticSelect className="min-w-0 flex-1" aria-label={side === 'from' ? 'From' : 'To'} value={choice[side]} disabled={busy}
              onValueChange={value => changeLink({ ...choice, mode: 'live', [side]: Number(value) })}>
              {regions.map((r, i) => r.kind !== 'Arrow' && r.kind !== 'Color' && <option key={i} value={i}
                disabled={excluded.has(i) || choice[side === 'from' ? 'to' : 'from'] === i}>
                {i + 1} · {name(i)}{excluded.has(i) ? ' (excluded)' : ''}
              </option>)}
            </SemanticSelect>
          </label>)}
          <button className={sketchButton} disabled={busy || suspended} onClick={() =>
            changeLink({ mode: 'live', from: choice.to, to: choice.from })}>Reverse</button>
        </>}
      </div>
      <p>{suspended ? 'An endpoint is excluded. Only the ink will be kept until you restore or replace it.'
        : choice.mode === 'ink' ? 'Keep the drawn arrow without a graph link.'
          : 'Changing direction or endpoints replaces the ink with a connector that follows the shapes. Choose Ink with link to reset.'}</p>
    </> : <p>{excluded.has(selected) ? 'Excluded from the sketch. Restore this region to include it again.' : 'Select a region to rename or exclude it. Handwriting stays as ink. Pinch, or hold Ctrl or ⌘ and scroll, to zoom.'}</p>}
  </>
}
