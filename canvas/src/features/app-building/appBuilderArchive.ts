import type { AppBuilderDraft } from './appBuilderTypes'

const encoder = new TextEncoder()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function header(size: number, fill: (view: DataView) => void): Uint8Array {
  const bytes = new Uint8Array(size)
  fill(new DataView(bytes.buffer))
  return bytes
}

function zipBytes(draft: AppBuilderDraft): Uint8Array {
  const local: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const file of draft.files) {
    const name = encoder.encode(file.path)
    const body = encoder.encode(file.text)
    const crc = crc32(body)
    const localHeader = header(30 + name.length, view => {
      view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x0800, true)
      view.setUint16(8, 0, true); view.setUint16(10, 0, true); view.setUint16(12, 33, true)
      view.setUint32(14, crc, true); view.setUint32(18, body.length, true)
      view.setUint32(22, body.length, true); view.setUint16(26, name.length, true)
      new Uint8Array(view.buffer, 30, name.length).set(name)
    })
    local.push(localHeader, body)
    const centralHeader = header(46 + name.length, view => {
      view.setUint32(0, 0x02014b50, true); view.setUint16(4, 20, true); view.setUint16(6, 20, true)
      view.setUint16(8, 0x0800, true); view.setUint16(10, 0, true); view.setUint16(12, 0, true)
      view.setUint16(14, 33, true); view.setUint32(16, crc, true)
      view.setUint32(20, body.length, true); view.setUint32(24, body.length, true)
      view.setUint16(28, name.length, true); view.setUint32(42, offset, true)
      new Uint8Array(view.buffer, 46, name.length).set(name)
    })
    central.push(centralHeader)
    offset += localHeader.length + body.length
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0)
  const end = header(22, view => {
    view.setUint32(0, 0x06054b50, true); view.setUint16(8, draft.files.length, true)
    view.setUint16(10, draft.files.length, true); view.setUint32(12, centralSize, true)
    view.setUint32(16, offset, true)
  })
  return new Uint8Array([...local.flatMap(part => [...part]), ...central.flatMap(part => [...part]), ...end])
}

export function downloadAppBuilderDraft(draft: AppBuilderDraft): void {
  const blob = new Blob([zipBytes(draft)], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${draft.slug}.zip`
  link.rel = 'noopener'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

