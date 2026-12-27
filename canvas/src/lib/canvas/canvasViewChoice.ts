let choices = 0
let opening = { documentName: '', choices: 0 }

/** Call when the user picks a surface, renderer or document mode. */
export function recordCanvasViewChoice(): void {
  choices += 1
}

/** Call when opening a document applies the view that the document asks for. */
export function recordCanvasViewOpening(documentName: string): void {
  opening = { documentName, choices }
}

/** For a runtime that can start or restart after its document has opened. */
export function isCanvasViewChosenSinceOpening(documentName: string | null | undefined): boolean {
  return !!documentName && opening.documentName === documentName && opening.choices !== choices
}

/**
 * Call when an opening starts. The result says whether the user has picked a view since then.
 * One opening applies its view several times, and a repeat must not replace the user's choice.
 */
export function trackCanvasViewChoice(): () => boolean {
  const start = choices
  return () => choices !== start
}
