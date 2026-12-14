export function isLikelyCorruptedPdfText(text: string): boolean {
  const raw = String(text || '').trim()
  if (raw.length < 12) return false

  const normalized = raw.replace(/\s+/g, ' ')
  const upper = (normalized.match(/[A-Z]/g) || []).length
  const lower = (normalized.match(/[a-z]/g) || []).length
  const digits = (normalized.match(/[0-9]/g) || []).length
  const weirdSymbols = (normalized.match(/[%$#_]/g) || []).length
  const symbolPunctuation = (normalized.match(/['"&()*+,\-./:;<=>?@[\\\]^_`{|}~%$#]/g) || []).length
  const latinSupplement = (normalized.match(/[\u00A1-\u00FF]/g) || []).length
  const digitLetterTransitions = (normalized.match(/(?:[A-Za-z][0-9]|[0-9][A-Za-z])/g) || []).length
  const longCipherishTokens = normalized
    .split(/\s+/)
    .filter(token => {
      const lowerInToken = (token.match(/[a-z]/g) || []).length
      return token.length >= 8 && /[A-Z]/.test(token) && lowerInToken <= 1 && /[%$#&()0-9'".*-]/.test(token)
    })
    .length
  const longUpperTokens = normalized
    .split(/\s+/)
    .filter(token => token.length >= 14 && /^[A-Z]+$/.test(token))
    .length

  const uppercaseHeavy = upper >= 6 && lower <= Math.max(2, Math.floor(upper / 5))
  if (digitLetterTransitions >= 2 && uppercaseHeavy) return true
  if (longCipherishTokens >= 1 && uppercaseHeavy) return true
  if (longUpperTokens >= 1 && uppercaseHeavy) return true
  if (upper === 0 && lower === 0 && digits >= 2 && symbolPunctuation >= 6) return true
  if (latinSupplement >= 2 && uppercaseHeavy) return true
  if (weirdSymbols >= 1 && digits >= 2 && uppercaseHeavy) return true
  return false
}
