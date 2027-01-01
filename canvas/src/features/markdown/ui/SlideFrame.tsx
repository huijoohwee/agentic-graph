import React from 'react'

type SlideFrameProps = {
  frameClassName: string
  slideStyle: React.CSSProperties
  /** Plays once when the frame appears, so give the frame a key per slide. */
  transition?: string
  onDoubleClick?: (e: React.MouseEvent) => void
  children: React.ReactNode
}

export function SlideFrame(props: SlideFrameProps) {
  const {
    frameClassName,
    slideStyle,
    transition,
    onDoubleClick,
    children,
  } = props

  return (
    <article
      className={frameClassName}
      style={slideStyle}
      data-agentic-slide-transition={transition || undefined}
      onDoubleClick={onDoubleClick}
    >
      {children}
    </article>
  )
}
