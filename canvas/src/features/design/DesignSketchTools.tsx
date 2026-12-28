import React from 'react'
import { Circle, Copy, Diamond, Eraser, PencilLine, ScanLine, Spline, Square, StickyNote, Trash2, Triangle, Type } from 'lucide-react'
import { useGraphStore } from '@/hooks/useGraphStore'
import { getIconSizeClass } from '@/lib/ui'
import { reviewImageSketch } from '@/features/graph-editor/imageSketchAction'
import { useSketchTools, type SketchToolId } from '@/features/graph-editor/canvasSketchFigures'
import { SketchStyleControls, useSelectedFigures } from '@/features/graph-editor/SketchStyleControls'

const tools: { id: SketchToolId; label: string; hint: string; icon: typeof PencilLine }[] = [
  { id: 'pen', label: 'Pen', hint: 'Draw freehand on the canvas.', icon: PencilLine },
  { id: 'eraser', label: 'Eraser', hint: 'Drag across drawn figures to erase them.', icon: Eraser },
  { id: 'text', label: 'Text', hint: 'Click the canvas to place text, then rename it under Style.', icon: Type },
  { id: 'note', label: 'Note', hint: 'Click the canvas to place a note, then rename it under Style.', icon: StickyNote },
  { id: 'rectangle', label: 'Rectangle', hint: 'Drag on the canvas to size it, or click for a default size.', icon: Square },
  { id: 'ellipse', label: 'Ellipse', hint: 'Drag on the canvas to size it, or click for a default size.', icon: Circle },
  { id: 'diamond', label: 'Diamond', hint: 'Drag on the canvas to size it, or click for a default size.', icon: Diamond },
  { id: 'triangle', label: 'Triangle', hint: 'Drag on the canvas to size it, or click for a default size.', icon: Triangle },
]

// Drawing tools for the 2D canvas. They set the shared sketch tool that the canvas gesture reads.
export function DesignSketchTools({ showTools = true }: { showTools?: boolean }) {
  const toolId = useGraphStore(state => state.graphEditorToolId), setToolId = useGraphStore(state => state.setGraphEditorToolId)
  const iconClass = getIconSizeClass(useGraphStore(state => state.uiIconScale)), strokeWidth = useGraphStore(state => state.uiIconStrokeWidth)
  const tool = useSketchTools(state => state.tool), setTool = useSketchTools(state => state.setTool)
  const figures = useSelectedFigures()
  const [status, setStatus] = React.useState('')
  const drawing = toolId === 'node' ? tool : null
  const choose = (id: SketchToolId) => {
    const next = drawing === id ? null : id
    // The style controls act on a selection first, so start a new drawing without one.
    if (next) useGraphStore.getState().selectNode(null)
    setTool(next)
    setToolId(next ? 'node' : 'select')
    setStatus('')
  }
  const act = (kind: 'erase' | 'duplicate', done: string) => {
    void import('@/features/graph-editor/authorCanvasTool').then(({ authorCanvasTool }) => authorCanvasTool({ tool: kind, ids: figures.map(n => n.id) }))
      .then(result => {
        setStatus(done + ' ' + figures.length + (figures.length === 1 ? ' figure.' : ' figures.'))
        if (Array.isArray(result) && result.length === 1) useGraphStore.getState().selectNode(result[0])
      }).catch(error => setStatus(error instanceof Error ? error.message : 'Unable to edit the drawing.'))
  }
  const item = (label: string, Icon: typeof PencilLine, props: React.ButtonHTMLAttributes<HTMLButtonElement>) =>
    <button key={label} type="button" aria-label={label} title={label} {...props}>
      <Icon className={iconClass} strokeWidth={strokeWidth} aria-hidden={true} />
    </button>
  return <section aria-label="Drawing tools" data-selection-target="design-drawing-tools" className="grid gap-2 pb-2">
    {showTools && <nav className="agentic-toggle-group" aria-label="Drawing tool">
      {tools.map(t => item(t.label, t.icon, { 'aria-pressed': drawing === t.id, onClick: () => choose(t.id) }))}
      {item('Connect figures', Spline, { 'aria-pressed': toolId === 'edge', onClick: () => { setTool(null); setToolId(toolId === 'edge' ? 'select' : 'edge') } })}
      {item('Image to Sketch', ScanLine, { onClick: () => void reviewImageSketch() })}
      {item('Duplicate selection', Copy, { disabled: !figures.length, onClick: () => act('duplicate', 'Duplicated') })}
      {item('Delete selection', Trash2, { disabled: !figures.length, onClick: () => act('erase', 'Deleted') })}
    </nav>}
    <SketchStyleControls report={setStatus} />
    <p role="status" className="agentic-panel-section-description">{status || tools.find(t => t.id === drawing)?.hint || (toolId === 'edge' ? 'Choose a figure at each end of the connector.' : '')}</p>
  </section>
}
