import { readFlatYaml, splitLines } from '../markdown/markdownLines.js'

export const SLIDE_LAYOUT_NAMES = ['default', 'cover', 'intro', 'center', 'two-cols'] as const
export type SlideLayoutName = typeof SLIDE_LAYOUT_NAMES[number]

export const SLIDE_TRANSITIONS = ['none', 'fade', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'zoom'] as const
export type SlideTransition = typeof SLIDE_TRANSITIONS[number]

/** An unknown name plays as a fade, on screen and in the exported file. */
export const resolveSlideTransition = (value: unknown): SlideTransition => {
  const name = String(value ?? '').trim().toLowerCase()
  if (!name) return 'none'
  return (SLIDE_TRANSITIONS as readonly string[]).includes(name) ? name as SlideTransition : 'fade'
}

export type SlideSettings = {
  layout: SlideLayoutName
  unknownLayout: string
  transition: SlideTransition
  background: string
  footer: string
  /** False when the deck or slide turns click steps off. */
  steps: boolean
}

const text = (value: unknown): string => Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : ''

/** Resolve one slide's settings over the deck defaults. A deck-level cover layout applies to the first slide only. */
export const readSlideSettings = (deckYaml: string, slideYaml: string, index: number): SlideSettings => {
  const deck = readFlatYaml(splitLines(deckYaml)), slide = readFlatYaml(splitLines(slideYaml))
  const read = (key: string): string => text(slide[key]) || text(deck[key])
  const own = text(slide.layout).toLowerCase(), inherited = text(deck.layout).toLowerCase()
  const name = own || (index > 0 && (inherited === 'cover' || inherited === 'intro') ? '' : inherited) || 'default'
  const known = (SLIDE_LAYOUT_NAMES as readonly string[]).includes(name)
  const switchOf = (yaml: Record<string, unknown>): string => {
    const value = yaml.fragments
    return (typeof value === 'object' && value && !Array.isArray(value) ? (value as Record<string, string>).enabled ?? '' : text(value)) || text(yaml.fragmentEnabled)
  }
  return {
    layout: known ? name as SlideLayoutName : 'default',
    unknownLayout: known ? '' : name,
    transition: resolveSlideTransition(read('transition')),
    background: read('background'),
    footer: ['authors', 'institution', 'meeting', 'date', 'venue'].map(read).filter(Boolean).join(' · ').slice(0, 160),
    steps: (switchOf(slide) || switchOf(deck)).toLowerCase() !== 'false',
  }
}

/** The revision a deck projects, as `continuity_id@version`; empty unless both are present. */
export const readRevisionStamp = (deckYaml: string): string => {
  const deck = readFlatYaml(splitLines(deckYaml))
  const id = text(deck.continuity_id), version = text(deck.version)
  return id && version && id.length <= 120 && version.length <= 40 ? `${id}@${version}` : ''
}
