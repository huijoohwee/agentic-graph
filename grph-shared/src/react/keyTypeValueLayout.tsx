import { KeyTypeValueRow } from 'agentic-design-system/react/ktv'
import 'agentic-design-system/toolbar.css'
import type { HTMLAttributes, ReactNode, Ref } from 'react'
import {
  KTV_DEFAULT_HEADER_LABELS,
  KTV_HEADER_LABEL_CLASS_NAME,
  KTV_SECTION_STACK_CLASS_NAME,
} from '../ui/keyTypeValueRows.js'
import { UI_THEME_TOKENS } from '../ui/themeTokens.js'

export interface KeyTypeValueHeaderProps {
  keyLabel?: ReactNode
  typeLabel?: ReactNode
  valueLabel?: ReactNode
  actions?: ReactNode
  headerRef?: Ref<HTMLElement>
  className?: string
  typographyClassName?: string
}

export interface KeyTypeValueSectionStackProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode
}

export function KeyTypeValueHeader({
  keyLabel = KTV_DEFAULT_HEADER_LABELS.keyLabel,
  typeLabel = KTV_DEFAULT_HEADER_LABELS.typeLabel,
  valueLabel = KTV_DEFAULT_HEADER_LABELS.valueLabel,
  actions,
  headerRef,
  className,
  typographyClassName,
}: KeyTypeValueHeaderProps) {
  const rootClassName = [
    `agentic-sticky-header z-20 border-b ${UI_THEME_TOKENS.panel.border}`,
    className || '',
    typographyClassName || '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <header ref={headerRef} className={rootClassName} data-agentic-sticky="true">
      <KeyTypeValueRow keyNode={keyLabel} typeNode={typeLabel}
        keyClassName={KTV_HEADER_LABEL_CLASS_NAME} typeClassName={KTV_HEADER_LABEL_CLASS_NAME} valueClassName={KTV_HEADER_LABEL_CLASS_NAME}
        valueNode={<section className="flex w-full min-w-0 items-center justify-start gap-1 overflow-hidden sm:justify-end">
          <span className="min-w-0 truncate">{valueLabel}</span>
          {actions ? <span className="flex shrink-0 items-center">{actions}</span> : null}
        </section>} />
    </header>
  )
}

export function KeyTypeValueSectionStack({
  children,
  className,
  ...sectionProps
}: KeyTypeValueSectionStackProps) {
  return (
    <section
      {...sectionProps}
      className={[KTV_SECTION_STACK_CLASS_NAME, className || '']
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </section>
  )
}
