import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useGraphStore } from '@/hooks/useGraphStore'
import { readNodeSketch } from '@/lib/graph/canvasSketch'
import type { GraphNode } from '@/lib/graph/types'
import { UI_THEME_TOKENS } from '@/lib/ui/theme-tokens'
import { PanelColorPicker } from '@/lib/ui/PanelColorPicker'
import { defaultStyle, readSketchStyle, sameInk, sketchColors, useSketchTools, type SketchStyle } from './canvasSketchFigures'

const swatches = Object.entries({ default: defaultStyle.color, ...sketchColors })
const choices = {
  fill: [['none', 'No fill'], ['tint', 'Tinted fill'], ['solid', 'Solid fill']],
  line: [['solid', 'Solid line'], ['dashed', 'Dashed line'], ['dotted', 'Dotted line']],
  width: [[defaultStyle.width, 'Small'], [5, 'Medium'], [8, 'Large'], [12, 'Extra large']],
} as const
const marks: Record<string, React.ReactNode> = {
  none: <rect x="3" y="3" width="14" height="14" rx="2" fill="none" />,
  tint: <rect x="3" y="3" width="14" height="14" rx="2" fillOpacity=".25" />,
  solid: <rect x="3" y="3" width="14" height="14" rx="2" />,
}

export function useSelectedFigures(): GraphNode[] {
  const { nodes, selectedNodeId, selectedNodeIds } = useGraphStore(useShallow(s => ({
    nodes: s.graphData?.nodes, selectedNodeId: s.selectedNodeId, selectedNodeIds: s.selectedNodeIds })))
  return React.useMemo(() => {
    const ids = new Set(selectedNodeIds?.length ? selectedNodeIds : selectedNodeId ? [selectedNodeId] : [])
    return (nodes ?? []).filter(n => ids.has(n.id) && readNodeSketch(n) && n.properties?.['visual:sketchBackground'] !== true)
  }, [nodes, selectedNodeId, selectedNodeIds])
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div role="group" aria-label={label} className="flex min-w-0 items-center gap-2">
    <span className={'w-14 shrink-0 text-xs ' + UI_THEME_TOKENS.text.secondary}>{label}</span>
    {children}
  </div>
}
const Choices = ({ children }: { children: React.ReactNode }) => <div className="agentic-toggle-group">{children}</div>

// Style the selected figures, or set the style of the next drawing when nothing is selected.
export function SketchStyleControls({ report }: { report: (text: string) => void }) {
  const figures = useSelectedFigures()
  const next = useSketchTools(state => state.style), setStyle = useSketchTools(state => state.setStyle)
  const first = figures[0], sketch = first && readNodeSketch(first)
  const style: SketchStyle = sketch ? readSketchStyle(sketch, first.properties?.['visual:opacity']) : next
  const unlined = !!figures.length && figures.every(n => readNodeSketch(n)!.marks.every(m => m.stroke === 'none' || m.width === 0))
  const [opacity, setOpacity] = React.useState<number | null>(null)
  const change = (value: Partial<SketchStyle>) => {
    setStyle(value)
    if (!figures.length) return
    void import('./authorCanvasTool').then(({ authorCanvasTool }) => authorCanvasTool({ tool: 'restyle', ids: figures.map(n => n.id), change: value }))
      .then(() => report('Restyled ' + figures.length + (figures.length === 1 ? ' figure.' : ' figures.')))
      .catch(error => report(error instanceof Error ? error.message : 'Unable to restyle.'))
  }
  const commitOpacity = () => {
    if (opacity !== null && opacity !== style.opacity) change({ opacity })
    setOpacity(null)
  }
  // The picker reports every drag step; the figures are restyled once, when it closes.
  const [ink, setInk] = React.useState<string | null>(null)
  const commitInk = () => {
    if (ink !== null && ink !== style.color) change({ color: ink })
    setInk(null)
  }
  const shown = opacity ?? style.opacity
  return <fieldset className="agentic-panel-section-content grid gap-2" aria-label="Drawing style">
    <p className={'text-xs ' + UI_THEME_TOKENS.text.tertiary}>{figures.length ? figures.length + (figures.length === 1 ? ' figure selected' : ' figures selected') : 'Style for the next drawing'}</p>
    <Row label="Color"><div className="grid min-w-0 gap-1">
      {[swatches.slice(0, 6), swatches.slice(6)].map((row, i) => <Choices key={i}>
        {row.map(([name, color]) => <button key={name} type="button" title={name}
          aria-label={'Color: ' + name} aria-pressed={sameInk(style.color, color, 4)} onClick={() => change({ color })}>
          <span aria-hidden="true" className="h-4 w-4 rounded-full border border-[var(--kg-border)]" style={{ background: color }} />
        </button>)}
        {i === 1 && <PanelColorPicker aria-label="Custom color" title="Custom color"
          value={ink ?? (style.color === 'none' ? defaultStyle.color : style.color)}
          onValueChange={setInk} onPaletteClose={commitInk} />}
      </Choices>)}
    </div></Row>
    <Row label="Opacity">
      <input type="range" aria-label="Opacity" min={10} max={100} step={5} value={Math.round(shown * 100)}
        onChange={event => setOpacity(event.target.valueAsNumber / 100)} onPointerUp={commitOpacity} onKeyUp={commitOpacity} onBlur={commitOpacity} />
      <output className="text-xs">{Math.round(shown * 100)}%</output>
    </Row>
    <Row label="Fill"><Choices>{choices.fill.map(([value, label]) => <button key={value} type="button" aria-label={label} title={label}
      aria-pressed={style.fill === value} onClick={() => change({ fill: value })}>
      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true" fill="currentColor" stroke="currentColor" strokeWidth="1.5">{marks[value]}</svg>
    </button>)}</Choices></Row>
    <Row label="Line"><Choices>{choices.line.map(([value, label]) => <button key={value} type="button" aria-label={label}
      title={unlined ? 'Text and traced ink have no line to change' : label} disabled={unlined} aria-pressed={!unlined && style.line === value} onClick={() => change({ line: value })}>
      <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
        <path d="M2 10H18" strokeDasharray={value === 'dashed' ? '4 5' : value === 'dotted' ? '0 5' : undefined} />
      </svg>
    </button>)}</Choices></Row>
    <Row label="Size"><Choices>{choices.width.map(([value, label]) => <button key={value} type="button" className="text-xs font-semibold" aria-label={label + ' line'}
      title={unlined ? 'Text and traced ink have no line to change' : label} disabled={unlined} aria-pressed={!unlined && style.width === value} onClick={() => change({ width: value })}>
      {{ Small: 'S', Medium: 'M', Large: 'L', 'Extra large': 'XL' }[label]}
    </button>)}</Choices></Row>
  </fieldset>
}
