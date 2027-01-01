import { readFlatYaml, splitLines } from '../markdown/markdownLines.js'

/** The page that slides are laid out on, in points: 16:9, as PowerPoint opens it. */
export const SLIDE_STAGE = Object.freeze({ width: 960, height: 540 })

export const SLIDE_LAYOUT_NAMES = ['default', 'cover', 'intro', 'center', 'two-cols'] as const
export type SlideLayoutName = typeof SLIDE_LAYOUT_NAMES[number]

export const SLIDE_TRANSITIONS = ['none', 'fade', 'slide-left', 'slide-right', 'slide-up', 'slide-down', 'zoom', 'wipe', 'cover', 'split'] as const
export type SlideTransition = typeof SLIDE_TRANSITIONS[number]

/** An unknown name plays as a fade, on screen and in the exported file. */
export const resolveSlideTransition = (value: unknown): SlideTransition => {
  const name = String(value ?? '').trim().toLowerCase()
  if (!name) return 'none'
  return (SLIDE_TRANSITIONS as readonly string[]).includes(name) ? name as SlideTransition : 'fade'
}

/** How a click step enters, on screen and in the exported file. */
export const SLIDE_STEP_EFFECTS = ['appear', 'fade', 'fly-in', 'wipe', 'zoom'] as const
export type SlideStepEffect = typeof SLIDE_STEP_EFFECTS[number]
export const resolveStepEffect = (value: unknown): SlideStepEffect => {
  const name = String(value ?? '').trim().toLowerCase()
  return (SLIDE_STEP_EFFECTS as readonly string[]).includes(name) ? name as SlideStepEffect : 'appear'
}
/** Seconds before a slide moves on by itself; 0 waits for a click. */
export const resolveSlideAdvance = (value: unknown): number => {
  const seconds = Number.parseFloat(String(value ?? ''))
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(3_600, Math.round(seconds * 10) / 10) : 0
}
export const isSlideHidden = (value: unknown): boolean => /^(?:true|yes)$/i.test(String(value ?? '').trim())

export type SlideSettings = {
  layout: SlideLayoutName
  unknownLayout: string
  transition: SlideTransition
  /** Seconds before the slide moves on by itself. */
  advance?: number
  /** Kept in the deck and the file, and skipped when presenting. */
  hidden?: boolean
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
    ...(resolveSlideAdvance(read('advance')) ? { advance: resolveSlideAdvance(read('advance')) } : {}),
    ...(isSlideHidden(slide.hidden) ? { hidden: true } : {}),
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
