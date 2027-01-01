import { resolveStepEffect } from 'grph-shared/presentation/slideSettings'

export { resolveStepEffect }

export type MarkdownFragmentGateOptions = {
  enabled?: boolean
  tags?: string[]
  classNames?: string[]
  currentStep?: number
} | null | undefined

/** `effect` is set when the step names one. It plays on the click that shows the step and not again. */
export type MarkdownFragmentGate = { step: number; hidden: boolean; matchedTag: boolean; effect?: string }

/**
 * Decide whether an element is a click step and whether it is still hidden.
 * Slides arrive with numbered steps; `nextStep` numbers the rest. A `v-mark` is styling only, unless it names a step.
 */
export const readMarkdownFragmentGate = (
  element: Element,
  options: MarkdownFragmentGateOptions,
  nextStep: () => number,
): MarkdownFragmentGate | null => {
  const tag = element.tagName.toLowerCase()
  if (!options?.enabled || tag === 'v-clicks') return null
  const explicit = (element.getAttribute('data-fragment-index') || element.getAttribute('at') || '').trim()
  const matchedTag = (options.tags || []).some(name => name.toLowerCase() === tag) && (tag !== 'v-mark' || Boolean(explicit))
  if (!matchedTag && !(options.classNames || []).some(name => element.classList?.contains(name))) return null
  const parsed = explicit ? Number.parseInt(explicit, 10) : nextStep()
  const step = Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  const current = Number.isFinite(options.currentStep) ? Math.max(0, options.currentStep || 0) : 0
  const named = element.hasAttribute('effect') ? resolveStepEffect(element.getAttribute('effect')) : ''
  return { step, hidden: step <= 0 || current < step, matchedTag, ...(named ? { effect: current === step ? named : 'appear' } : {}) }
}
