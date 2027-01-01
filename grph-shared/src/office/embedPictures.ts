import { MEDIA_TYPES } from './officeParts.js'

export const toBase64 = (bytes: Uint8Array): string => {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

/** Move pictures into link definitions after the text. Those that do not fit are counted in `dropped`. */
export const embedPictures = <Read extends { markdown: string; assets: Record<string, Uint8Array>; dropped: string[] }>(read: Read, limit: number): Read => {
  let { markdown } = read, used = 0, left = 0
  const definitions: string[] = []
  for (const [name, bytes] of Object.entries(read.assets)) {
    const type = MEDIA_TYPES[name.split('.').pop()?.toLowerCase() ?? '']
    if (!type?.startsWith('image/') || used + bytes.length > limit) { left += 1; continue }
    used += bytes.length
    const data = `data:${type};base64,${toBase64(bytes)}`
    markdown = markdown.split(`](${name})`).join(`][${name}]`)
    for (const [before, after] of [['src="', '"'], ['poster="', '"'], ["background: '", "'"]]) markdown = markdown.split(`${before}${name}${after}`).join(`${before}${data}${after}`)
    if (markdown.includes(`][${name}]`)) definitions.push(`[${name}]: ${data}`)
  }
  return { ...read, markdown: definitions.length > 0 ? `${markdown}\n${definitions.join('\n')}\n` : markdown, dropped: [...read.dropped, ...(left > 0 ? [`${left} ${left === 1 ? 'picture that is' : 'pictures that are'} too large or of another type`] : [])] }
}
