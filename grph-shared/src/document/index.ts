/** The one reader and writer for Word files. Other code imports it or pins the portable build; it does not write its own. */
export { createDocument, DOCUMENT_MIME_TYPE, documentProperties, openDocument, saveDocument, setDocumentProperties, type DocumentProperties, type WordDocument } from './documentPackage.js'
export { ASSET_LIMITS, listSlideAssetSources } from '../presentation/slideAssets.js'
export { type DocumentAssets, type DocumentCommentInput, type DocumentContent, type ParagraphFormat } from './documentContent.js'
export {
  addHeading, addList, addPageBreak, addParagraph, addPicture, addSection, addTable, copyStyles, listBlocks, listStyles, removeBlock, removeStyle, setPage, setPageEdge, setTableCell, tableRows, unwrapTable,
  type DocumentBlock, type PageEdge, type PageSetup, type Placement, type TableCell, type TableInput,
} from './documentBlocks.js'
export { documentOutline, documentStatistics, documentText, fillDocument, replaceText, type ReplaceOptions, type TextMatch, type TextView } from './documentText.js'
export { addComment, listChanges, listComments, removeComment, replyToComment, resolveComment, settleChanges, type DocumentChange, type DocumentComment } from './documentReview.js'
export { listPictures, replacePicture, type DocumentPicture } from './documentPictures.js'
export { checkDocument, type DocumentProblem } from './documentCheck.js'
export { buildDocumentFromMarkdown, type DocumentArtifact, type MarkdownDocumentInput } from './documentFromMarkdown.js'
export { renderDocumentPage, type DocumentPage } from './documentPreview.js'
export { readDocumentAsMarkdown, type DocumentMarkdown, type DocumentToMarkdownOptions } from './documentToMarkdown.js'
export { listMarkdownChanges, settleMarkdownChanges, trackMarkdownEdit, type ChangeAuthor, type MarkdownChange } from '../markdown/trackedChanges.js'
