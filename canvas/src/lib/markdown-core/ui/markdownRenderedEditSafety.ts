// The rendered Viewer can be turned back into Markdown only for these constructs. Anything else
// (comments, footnotes, math, images, HTML, super and subscript, reference links, titled links,
// escapes, entities, hard breaks) is lost or rewritten on save, so those blocks are edited as source.
const KEPT_CONSTRUCTS = [
  /^\s*(?:[-*+]\s+)?\[[ xX]\]\s/,
  /`[^`\n]*`/g,
  /\[\[[^\]\n]+\]\]/g,
  /(?<![!\]])\[[^[\]\n]+\]\([^()\s<>"']+\)/g,
  /<\/?u>/g,
  /~~/g,
]

const LOSSY_SYNTAX = /[<\\$^~[\]]|&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);| {2,}\n/i

export const canEditRenderedMarkdown = (source: string): boolean =>
  !LOSSY_SYNTAX.test(KEPT_CONSTRUCTS.reduce((text, construct) => text.replace(construct, ''), String(source || '')))

/**
 * Shows a block's Markdown in place of its rendered view, for a block that cannot be saved from that view.
 * This is a deliberate exception to "activation must not rebuild rendered content", which
 * scripts/check-design-system-ktv.mjs asserts for editInitialization.ts. Only the edit root's content
 * changes, and the shared surface remounts the block on exit, so React never reconciles the replaced nodes.
 */
export const showMarkdownSourceForEditing = (root: HTMLElement, source: string): void => {
  if (root.textContent === source) return
  root.textContent = source
  root.style.whiteSpace = 'pre-wrap'
}
