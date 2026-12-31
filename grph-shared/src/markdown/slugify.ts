/** ASCII segment for graph, file and URL ids. Saved documents hold these, so its output is fixed. */
export const slugify = (text: string): string => {
  const normalized = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/["']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
  return normalized || 'x'
}

/**
 * Heading id, shared by every surface that renders, lists or links a heading. It equals
 * `slugify` until a heading uses letters or digits outside ASCII, which it keeps.
 */
export const headingAnchorId = (text: string): string =>
  String(text || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/["']/g, '')
    // `ℹ️` and its variation selector are symbols to a reader, though Unicode calls one a letter.
    .replace(/[\p{Extended_Pictographic}\p{Variation_Selector}]/gu, ' ')
    .match(/(?:\p{L}\p{M}*|\p{Nd})+/gu)
    ?.join('-') || 'x'
