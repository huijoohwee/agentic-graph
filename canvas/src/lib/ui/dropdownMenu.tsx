import React from 'react'
import { DropdownMenuSurface as SharedMenuSurface } from 'agentic-design-system/react/dropdown'

export { menuOptionClassName as dropdownMenuOptionClassName } from 'agentic-design-system/dropdown'

/** Preserve the host overlay geometry contract while Design System owns the menu. */
export function DropdownMenuSurface({ className = '', ...props }: React.ComponentProps<typeof SharedMenuSurface>) {
  return <SharedMenuSurface {...props} className={`kg-toolbar-dropdown-menu ${className}`} />
}
