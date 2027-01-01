import React from 'react'
import { SlideBar, type SlideAction } from 'agentic-design-system/react/viewer'
import { editSlides, type SlideEdit } from 'grph-shared/presentation/slideEdit'
import { resolveSlideTransition, SLIDE_TRANSITIONS } from 'grph-shared/presentation/slideSettings'
import { findSlideHeading } from 'grph-shared/presentation/slideSource'
import { useGraphStore } from '@/hooks/useGraphStore'
import type { Slide } from './markdownPreviewSlides'
import { replaceChangedLines, type ReplaceLineRange } from './replaceChangedLines'

const words = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1).replace(/-/g, ' ')}`
const LAYOUTS = [['', 'Automatic'], ['cover', 'Cover'], ['center', 'Centered'], ['two-cols', 'Two columns']].map(([value, label]) => ({ value: value!, label: label! }))

/** Change the deck's source. An edit that cannot be made says why instead of doing nothing. */
export const useSlideEdits = (markdownText: string, replaceLineRange: ReplaceLineRange | undefined): ((edit: SlideEdit) => boolean) | undefined => {
  const pushUiToast = useGraphStore(state => state.pushUiToast)
  const apply = React.useCallback((edit: SlideEdit) => {
    if (!replaceLineRange) return false
    try { replaceChangedLines(markdownText, editSlides(markdownText, edit), replaceLineRange); return true } catch (error) {
      pushUiToast({ id: 'slide-edit-failed', kind: 'error', message: error instanceof Error ? error.message : 'The slide could not be changed.' })
      return false
    }
  }, [markdownText, pushUiToast, replaceLineRange])
  return replaceLineRange && apply
}

/** The deck's slides, one at a time: step through them, change them and write what the speaker says. */
export function PresentationSlideBar({ slides, headMeta, activeSlideId, order, step, steps, onPrevious, onNext, onSelect, edit }: {
  slides: readonly Slide[]; headMeta: Record<string, unknown>; activeSlideId: number; order: readonly number[]; step: number; steps: number
  onPrevious: () => void; onNext: () => void; onSelect: (position: number) => void; edit?: (edit: SlideEdit) => boolean
}) {
  const inherited = String(headMeta.transition || '') ? resolveSlideTransition(headMeta.transition) : 'none'
  const settings = React.useMemo(() => [
    { key: 'layout', label: 'Layout', options: LAYOUTS },
    { key: 'transition', label: 'Transition', options: [{ value: '', label: inherited === 'none' ? 'None' : `${words(inherited)} (deck)` }, ...SLIDE_TRANSITIONS.filter(name => name !== 'none' || inherited !== 'none').map(value => ({ value, label: words(value) }))] },
    { key: 'advance', label: 'Advance after (s)' },
  ], [inherited])
  const shown = React.useMemo(() => order.map(id => slides[id]).filter((slide): slide is Slide => Boolean(slide)).map(({ meta, notes, text }) => ({
    title: findSlideHeading(text), hidden: /^(?:true|yes)$/i.test(String(meta.hidden ?? '')), notes: notes ?? '',
    settings: { layout: meta.layout === 'default' ? '' : String(meta.layout ?? ''), transition: String(meta.transition ?? ''), advance: String(meta.advance ?? '') },
  })), [order, slides])
  const current = Math.max(0, order.indexOf(activeSlideId))
  const act = (action: SlideAction): void => {
    const index = activeSlideId
    if (action === 'hide') edit?.({ type: 'settings', index, values: { hidden: shown[current]?.hidden ? '' : 'true' } })
    else if (action === 'add') { if (edit?.({ type: 'insert', index: index + 1 })) onSelect(current + 1) }
    else if (action === 'duplicate') { if (edit?.({ type: 'duplicate', index })) onSelect(current + 1) }
    else if (action === 'remove') { if (edit?.({ type: 'remove', index })) onSelect(Math.min(current, slides.length - 2)) }
    else { const to = index + (action === 'later' ? 1 : -1); if (edit?.({ type: 'move', index, to })) onSelect(to) }
  }
  return <SlideBar slides={shown} current={current} settings={settings} back={step > 0} forward={step < steps}
    onSelect={position => position === current + 1 ? onNext() : position === current - 1 ? onPrevious() : onSelect(position)}
    {...(edit ? { onAction: act, onSetting: (key: string, value: string) => { edit({ type: 'settings', index: activeSlideId, values: { [key]: value } }) }, onNotes: (notes: string) => { edit({ type: 'notes', index: activeSlideId, notes }) } } : {})} />
}
