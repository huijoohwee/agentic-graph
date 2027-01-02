import React from 'react'
const Timeline = React.lazy(() => import('@/features/markdown/ui/MarkdownDataViewTimelineView'))
export function WorkspaceDataViewTimelineSurface(props: React.ComponentProps<typeof Timeline>) {
  return <React.Suspense fallback={<p role="status">Loading Timeline…</p>}><Timeline {...props} /></React.Suspense>
}
