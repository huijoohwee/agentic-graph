/**
 * The Word reader and writer, and tracked changes in Markdown, as one browser module.
 * Run `node grph-shared/src/document/portable/build.mjs --write` after changing the document sources.
 */
import { fileURLToPath } from 'node:url'
import { buildPortableModule as buildModule, runPortableBuild } from '../../office/portableModule.mjs'

export const PORTABLE_EXPORTS = ['buildDocumentFromMarkdown', 'checkDocument', 'listMarkdownChanges', 'openDocument', 'readDocumentAsMarkdown', 'renderDocumentPage', 'settleMarkdownChanges', 'trackMarkdownEdit']
export const portableModuleUrl = new URL('./document.mjs', import.meta.url)
export const buildPortableModule = profile => buildModule({ folder: 'document', exports: PORTABLE_EXPORTS, profile })

if (process.argv[1] === fileURLToPath(import.meta.url)) await runPortableBuild(portableModuleUrl, await buildPortableModule())
