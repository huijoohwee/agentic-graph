import { strToU8, zipSync } from 'fflate'

import { FIXED_ZIP_DATE } from './markdownOfficeModel.js'

export const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
export const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

export type PackageRelationship = { type: string; target: string; external?: boolean }
export type PackageParts = Record<string, string | Uint8Array>

const escapeAttribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** Collect one part's relationships; `add` returns the id to use in that part's XML. */
export class RelationshipList {
  private readonly entries: PackageRelationship[] = []

  add(type: string, target: string, external = false): string {
    const full = type.startsWith('http') ? type : `${OFFICE_REL}/${type}`
    const at = this.entries.findIndex(entry => entry.type === full && entry.target === target && Boolean(entry.external) === external)
    if (at >= 0) return `rId${at + 1}`
    this.entries.push({ type: full, target, ...(external ? { external } : {}) })
    return `rId${this.entries.length}`
  }

  get size(): number { return this.entries.length }

  toXml(): string {
    return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.entries.map((entry, index) =>
      `<Relationship Id="rId${index + 1}" Type="${entry.type}" Target="${escapeAttribute(entry.target)}"${entry.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`
  }
}

/** Declare every part. XML parts need an exact type; media parts are typed by file extension. */
export const contentTypesXml = (paths: readonly string[], xmlTypes: ReadonlyArray<readonly [RegExp, string]>, extensionTypes: Record<string, string> = {}): string => {
  const extensions = new Set<string>(), overrides: string[] = []
  for (const path of paths.filter(name => !name.endsWith('.rels'))) {
    const type = xmlTypes.find(([pattern]) => pattern.test(path))?.[1], extension = path.split('.').pop() ?? ''
    if (type) overrides.push(`<Override PartName="/${path}" ContentType="${type}"/>`)
    else if (extensionTypes[extension]) extensions.add(extension)
    else throw new Error(`Package part has no content type: ${path}`)
  }
  const defaults = [...extensions].sort().map(extension => `<Default Extension="${extension}" ContentType="${extensionTypes[extension]}"/>`).join('')
  return `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${defaults}${overrides.join('')}</Types>`
}

/** Zip parts with fixed dates, so equal input gives equal bytes. */
export const zipOfficePackage = (parts: PackageParts): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(zipSync(Object.fromEntries(Object.entries(parts).map(([path, part]) => [path, typeof part === 'string' ? strToU8(part) : part])), { level: 6, mtime: FIXED_ZIP_DATE }))
