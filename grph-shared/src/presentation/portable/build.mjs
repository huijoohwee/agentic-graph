/**
 * The slide layout, lint, preview and PowerPoint reader and writer as one browser module.
 * Run `node grph-shared/src/presentation/portable/build.mjs --write` after changing the presentation sources.
 */
import { fileURLToPath } from 'node:url'
import { buildPortableModule as buildModule, runPortableBuild } from '../../office/portableModule.mjs'

export const PORTABLE_EXPORTS = ['buildPresentationArtifactFromDeck', 'buildSlideDeckSpec', 'editSlides', 'lintSlideDeck', 'openPresentation', 'readPresentation', 'readSlideBodies', 'readSlideParagraphs', 'renderSlideDeckSvg', 'SLIDE_STEP_EFFECTS', 'SLIDE_TRANSITIONS']
export const portableModuleUrl = new URL('./presentation.mjs', import.meta.url)
export const buildPortableModule = profile => buildModule({ folder: 'presentation', exports: PORTABLE_EXPORTS, profile })

if (process.argv[1] === fileURLToPath(import.meta.url)) await runPortableBuild(portableModuleUrl, await buildPortableModule())
