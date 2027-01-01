import { ActionButton } from 'agentic-design-system/react/panels'
import React from 'react'
import { Check, Braces } from 'lucide-react'
import IconButton from '@/components/IconButton'
import { useGraphStore } from '@/hooks/useGraphStore'
import { getIconSizeClass } from '@/lib/ui'
import type { Action } from '@/features/panels/ui/ActionsRowModel'
import { uiPrimaryIconActiveClassName } from '@/features/toolbar/ui/toolbarStyles'

function ActionsRowImpl({ actions, className }: { actions: Action[]; className?: string }) {
  const uiIconScale = useGraphStore(s => s.uiIconScale)
  const uiIconStrokeWidth = useGraphStore(s => s.uiIconStrokeWidth)
  const iconSizeClass = getIconSizeClass(uiIconScale)

  return (
    <section className={className || 'mb-2 flex items-center gap-2'}>
      {actions.map(a => {
        if (a.disabled) return null
        if (a.label === 'Format') {
          return (
            <IconButton
              key={a.label}
              title={a.label}
              onClick={() => void a.onClick()}
              className="App-toolbar__btn flex items-center justify-center"
              showTooltip
            >
              <Braces className={iconSizeClass} strokeWidth={uiIconStrokeWidth} />
            </IconButton>
          )
        }

        if (a.variant === 'primary' && a.label === 'Apply') {
          return (
            <IconButton
              key={a.label}
              title={a.label}
              onClick={() => void a.onClick()}
              className={`App-toolbar__btn flex items-center justify-center ${uiPrimaryIconActiveClassName}`}
              showTooltip
            >
              <Check className={iconSizeClass} strokeWidth={uiIconStrokeWidth} />
            </IconButton>
          )
        }

        return (
          <ActionButton tone={a.variant === 'primary' ? 'primary' : 'default'}
            key={a.label}
            data-kg-spotlight={a.spotlightId}
            onClick={() => void a.onClick()}
          >
            {a.label}
          </ActionButton>
        )
      })}
    </section>
  )
}

const ActionsRow = React.memo(ActionsRowImpl)
export default ActionsRow
