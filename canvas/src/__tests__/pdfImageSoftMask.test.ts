import zlib from 'node:zlib'
import { extractPageImages } from '@/lib/pdf/native/pdfImages'
import type { ParsedIndirectObject, PdfDict } from '@/lib/pdf/native/pdfObjects'

function buildImageResourceDict(refObj: number): PdfDict {
  return {
    kind: 'dict',
    map: {
      XObject: {
        kind: 'dict',
        map: {
          Img1: { obj: refObj, gen: 0 },
        },
      },
    },
  }
}

export async function testExtractPageImagesSkipsNearlyTransparentSoftMaskOverlays() {
  const objects = new Map<number, ParsedIndirectObject>()
  objects.set(1, {
    obj: 1,
    gen: 0,
    dict: {
      kind: 'dict',
      map: {
        Type: { kind: 'name', name: 'XObject' },
        Subtype: { kind: 'name', name: 'Image' },
        Filter: { kind: 'name', name: 'FlateDecode' },
        Width: { kind: 'number', value: 2 },
        Height: { kind: 'number', value: 1 },
        BitsPerComponent: { kind: 'number', value: 8 },
        ColorSpace: { kind: 'name', name: 'DeviceRGB' },
        DecodeParms: { kind: 'dict', map: {} },
        SMask: { obj: 2, gen: 0 },
      },
    },
    stream: zlib.deflateSync(Buffer.from([0xaa, 0xaa, 0xaa, 0xff, 0xff, 0xff])),
    rawStart: 0,
    rawEnd: 0,
  })
  objects.set(2, {
    obj: 2,
    gen: 0,
    dict: {
      kind: 'dict',
      map: {
        Type: { kind: 'name', name: 'XObject' },
        Subtype: { kind: 'name', name: 'Image' },
        Filter: { kind: 'name', name: 'FlateDecode' },
        Width: { kind: 'number', value: 2 },
        Height: { kind: 'number', value: 1 },
        BitsPerComponent: { kind: 'number', value: 8 },
        ColorSpace: { kind: 'name', name: 'DeviceGray' },
        DecodeParms: { kind: 'dict', map: {} },
      },
    },
    stream: zlib.deflateSync(Buffer.from([6, 6])),
    rawStart: 0,
    rawEnd: 0,
  })

  const assets = extractPageImages({
    objects,
    resources: buildImageResourceDict(1),
    contentBytes: Buffer.from('/Img1 Do', 'latin1'),
    pageIndex: 67,
    limit: 4,
  })

  if (assets.length !== 0) {
    throw new Error(`expected nearly transparent soft-mask image to be skipped, got ${assets.map(asset => asset.filename).join(', ')}`)
  }
}

export async function testExtractPageImagesPreservesMeaningfulSoftMaskAlphaAsRgbaPng() {
  const objects = new Map<number, ParsedIndirectObject>()
  objects.set(1, {
    obj: 1,
    gen: 0,
    dict: {
      kind: 'dict',
      map: {
        Type: { kind: 'name', name: 'XObject' },
        Subtype: { kind: 'name', name: 'Image' },
        Filter: { kind: 'name', name: 'FlateDecode' },
        Width: { kind: 'number', value: 2 },
        Height: { kind: 'number', value: 1 },
        BitsPerComponent: { kind: 'number', value: 8 },
        ColorSpace: { kind: 'name', name: 'DeviceRGB' },
        DecodeParms: { kind: 'dict', map: {} },
        SMask: { obj: 2, gen: 0 },
      },
    },
    stream: zlib.deflateSync(Buffer.from([255, 0, 0, 0, 0, 255])),
    rawStart: 0,
    rawEnd: 0,
  })
  objects.set(2, {
    obj: 2,
    gen: 0,
    dict: {
      kind: 'dict',
      map: {
        Type: { kind: 'name', name: 'XObject' },
        Subtype: { kind: 'name', name: 'Image' },
        Filter: { kind: 'name', name: 'FlateDecode' },
        Width: { kind: 'number', value: 2 },
        Height: { kind: 'number', value: 1 },
        BitsPerComponent: { kind: 'number', value: 8 },
        ColorSpace: { kind: 'name', name: 'DeviceGray' },
        DecodeParms: { kind: 'dict', map: {} },
      },
    },
    stream: zlib.deflateSync(Buffer.from([0, 255])),
    rawStart: 0,
    rawEnd: 0,
  })

  const assets = extractPageImages({
    objects,
    resources: buildImageResourceDict(1),
    contentBytes: Buffer.from('/Img1 Do', 'latin1'),
    pageIndex: 0,
    limit: 4,
  })

  if (assets.length !== 1) throw new Error(`expected one RGBA image asset, got ${assets.length}`)
  if (assets[0].contentType !== 'image/png') throw new Error(`expected PNG asset, got ${assets[0].contentType}`)
  if (assets[0].bytes[25] !== 6) throw new Error(`expected PNG color type 6 (RGBA), got ${String(assets[0].bytes[25])}`)
}

export async function testExtractPageImagesInfersGrayChannelWhenColorSpaceIsMissing() {
  const objects = new Map<number, ParsedIndirectObject>()
  objects.set(1, {
    obj: 1,
    gen: 0,
    dict: {
      kind: 'dict',
      map: {
        Type: { kind: 'name', name: 'XObject' },
        Subtype: { kind: 'name', name: 'Image' },
        Filter: { kind: 'name', name: 'FlateDecode' },
        Width: { kind: 'number', value: 2 },
        Height: { kind: 'number', value: 1 },
        BitsPerComponent: { kind: 'number', value: 8 },
        DecodeParms: { kind: 'dict', map: {} },
      },
    },
    stream: zlib.deflateSync(Buffer.from([0x11, 0x99])),
    rawStart: 0,
    rawEnd: 0,
  })

  const assets = extractPageImages({
    objects,
    resources: buildImageResourceDict(1),
    contentBytes: Buffer.from('/Img1 Do', 'latin1'),
    pageIndex: 0,
    limit: 4,
  })

  if (assets.length !== 1) throw new Error(`expected grayscale image asset, got ${assets.length}`)
  if (assets[0].contentType !== 'image/png') throw new Error(`expected PNG asset, got ${assets[0].contentType}`)
  if (assets[0].bytes[25] !== 0) throw new Error(`expected PNG color type 0 (grayscale), got ${String(assets[0].bytes[25])}`)
}
