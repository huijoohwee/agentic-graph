import React from 'react'
import { CollapsibleSection } from 'agentic-design-system/react/panels'
import usePersistedBoolean from '@/features/hooks/usePersistedBoolean'
import { getSchemaSubsectionStorageKey } from '@/lib/config'

export default function Subsection({
  title,
  children,
  defaultCollapsed = true,
}: {
  title: string
  children: React.ReactNode
  defaultCollapsed?: boolean
}) {
  const slug = String(title).toLowerCase().replace(/\s+/g, '-')
  const [collapsed, setCollapsed] = usePersistedBoolean(
    getSchemaSubsectionStorageKey(slug),
    defaultCollapsed,
  )
  return (
    <CollapsibleSection title={title} collapsed={collapsed} onToggle={setCollapsed}>{children}</CollapsibleSection>
  )
}
