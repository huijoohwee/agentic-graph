import zlib from 'node:zlib'
import { parseIndirectObjects, readStream } from '@/lib/pdf/native/pdfObjects'
import type { ParsedIndirectObject } from '@/lib/pdf/native/pdfObjects'

export async function testPdfReadStreamRespectsMaxDecodeBytes() {
  const prev = process.env.AGENTIC_OS_PDF_STREAM_MAX_DECODE_BYTES
  process.env.AGENTIC_OS_PDF_STREAM_MAX_DECODE_BYTES = '1024'
  try {
    const decoded = Buffer.alloc(256 * 1024, 0x61)
    const compressed = zlib.deflateSync(decoded)
    const objects = new Map<number, ParsedIndirectObject>()
    objects.set(1, {
      obj: 1,
      gen: 0,
      dict: { kind: 'dict', map: { Filter: { kind: 'name', name: 'FlateDecode' } } },
      stream: compressed,
      rawStart: 0,
      rawEnd: 0,
    })
    const out = readStream(objects, { obj: 1, gen: 0 }, null)
    if (!out.bytes) throw new Error('expected stream bytes')
    if (out.bytes.length !== compressed.length) throw new Error('expected decode to be bounded and fall back to raw bytes')
    if (out.decodeComplete) throw new Error('bounded decode fallback must not claim complete decoding')

    objects.set(2, {
      obj: 2,
      gen: 0,
      dict: { kind: 'dict', map: { Filter: { kind: 'name', name: 'BogusDecode' } } },
      stream: Buffer.from('encoded'),
      rawStart: 0,
      rawEnd: 0,
    })
    const unsupported = readStream(objects, { obj: 2, gen: 0 }, null, { onError: 'null' })
    if (unsupported.bytes) throw new Error('unsupported filter must not expose encoded bytes as decoded content')
    if (unsupported.decodeComplete) throw new Error('unsupported filter must not claim complete decoding')

    objects.set(3, {
      obj: 3,
      gen: 0,
      dict: {
        kind: 'dict',
        map: {
          Filter: {
            kind: 'array',
            items: [
              { kind: 'name', name: 'FlateDecode' },
              { kind: 'name', name: 'BogusDecode' },
            ],
          },
        },
      },
      stream: compressed,
      rawStart: 0,
      rawEnd: 0,
    })
    const chained = readStream(objects, { obj: 3, gen: 0 }, null, { onError: 'null' })
    if (chained.bytes) throw new Error('partially supported filter chain must fail closed')
    if (chained.decodeComplete) throw new Error('partially supported filter chain must not claim complete decoding')
  } finally {
    if (prev == null) delete process.env.AGENTIC_OS_PDF_STREAM_MAX_DECODE_BYTES
    else process.env.AGENTIC_OS_PDF_STREAM_MAX_DECODE_BYTES = prev
  }
}

export async function testParseIndirectObjectsUsesDeclaredStreamLengthWithoutSwallowingFollowingObjects() {
  const payload = Buffer.from('x\x9cS(T\xd0O\xabr+\xca5Pp\xc9W\x08T\x00\x00\'@\x04z', 'latin1')
  const pdf = Buffer.from([
    '91 0 obj\n',
    '<< /Length 24 /Filter /FlateDecode >>\n',
    'stream\n',
    payload.toString('latin1'),
    'endstream\n',
    'endobj\n',
    '92 0 obj\n',
    '<< /Length 4 >>\n',
    'stream\n',
    'test',
    'endstream\n',
    'endobj\n',
    '93 0 obj\n',
    '<< /DFCEGX 993 0 R /TSPJMR 994 0 R >>\n',
    'endobj\n',
  ].join(''), 'latin1')
  const objects = parseIndirectObjects(pdf)
  const object91 = objects.get(91)
  const object92 = objects.get(92)
  const object93 = objects.get(93)
  if (!object91?.stream || object91.stream.length !== 24) {
    throw new Error(`expected object 91 stream to honor declared length, got ${String(object91?.stream?.length || 0)}`)
  }
  if (!object92?.stream || object92.stream.toString('latin1') !== 'test') {
    throw new Error(`expected object 92 stream to remain reachable, got ${JSON.stringify(object92?.stream?.toString('latin1') || null)}`)
  }
  if (!object93?.dict || object93.rawStart <= (object91.rawEnd || 0)) {
    throw new Error(`expected object 93 to survive after object 91 stream parsing, got ${JSON.stringify(object93)}`)
  }
}
