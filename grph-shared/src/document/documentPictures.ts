import { inspectAsset } from '../presentation/slideAssets.js'
import { addPart, editPart, failDocument, freePartName, readPart, relate, relationshipsOf, storyParts, type WordDocument } from './documentPackage.js'
import { attribute, descendants, setAttribute } from '../office/xmlTree.js'

export type DocumentPicture = { part: string; /** Path of the picture inside the file. */ path: string; alt: string; bytes: Uint8Array }

const places = (doc: WordDocument) => storyParts(doc).flatMap(part => descendants(readPart(doc, part), 'w:drawing').flatMap(drawing => descendants(drawing, 'a:blip').flatMap(blip => {
  const target = relationshipsOf(doc, part).find(entry => entry.id === attribute(blip, 'r:embed') && !entry.external)?.target
  return target && doc.files[target] ? [{ part, blip, path: target, alt: attribute(descendants(drawing, 'wp:docPr')[0], 'descr') ?? '' }] : []
})))
export const listPictures = (doc: WordDocument): DocumentPicture[] => places(doc).map(({ part, path, alt }) => ({ part, path, alt, bytes: doc.files[path]! }))
/** Swap a picture, found by its path or its alt text. The frame keeps its size. Returns how many places changed. */
export const replacePicture = (doc: WordDocument, find: { path?: string; alt?: string }, bytes: Uint8Array): number => {
  const asset = inspectAsset(bytes)
  if (!asset || asset.kind !== 'image') failDocument('only PNG, JPEG and GIF pictures can be added.')
  const found = places(doc).filter(place => (find.path !== undefined || find.alt !== undefined) && (find.path === undefined || place.path === find.path) && (find.alt === undefined || place.alt === find.alt))
  if (found.length === 0) return 0
  const path = addPart(doc, freePartName(doc, 'word/media/image', asset!.extension), bytes)
  for (const { part, blip } of found) { editPart(doc, part); setAttribute(blip, 'r:embed', relate(doc, part, 'image', path)) }
  return found.length
}
