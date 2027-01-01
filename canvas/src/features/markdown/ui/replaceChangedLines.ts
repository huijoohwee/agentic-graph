export type ReplaceLineRange = (args: { startLine: number; endLine: number; replacementLines: string[] }) => void

/** Write only the lines that differ, so the rest of the source stays exactly as it was. */
export const replaceChangedLines = (before: string, after: string, replace: ReplaceLineRange): void => {
  const from = before.replace(/\r\n?/g, '\n').split('\n'), to = after.split('\n')
  let head = 0, tail = 0
  while (head < from.length && head < to.length && from[head] === to[head]) head += 1
  while (tail < from.length - head && tail < to.length - head && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail += 1
  if (head === from.length && head === to.length) return
  // A pure insertion has no line of its own to replace, so it carries a neighbour along.
  if (head === from.length - tail) { if (head > 0) head -= 1; else tail -= 1 }
  replace({ startLine: head + 1, endLine: from.length - tail, replacementLines: to.slice(head, to.length - tail) })
}
