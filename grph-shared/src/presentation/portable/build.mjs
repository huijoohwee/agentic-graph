/**
 * Bundle the slide layout, lint, preview and PowerPoint writer into one browser module without imports.
 * Repositories that cannot depend on this one pin the committed file by revision and digest.
 * Run `node grph-shared/src/presentation/portable/build.mjs --write` after changing the presentation sources.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const directory = fileURLToPath(new URL('.', import.meta.url))
export const PORTABLE_EXPORTS = ['buildPresentationArtifactFromDeck', 'buildSlideDeckSpec', 'lintSlideDeck', 'readSlideParagraphs', 'renderSlideDeckSvg']
export const portableModuleUrl = new URL('./presentation.mjs', import.meta.url)

export const buildPortableModule = async () => {
  const license = await readFile(new URL('../LICENSE', import.meta.resolve('fflate')), 'utf8')
  const banner = `/*! Generated from grph-shared/src/presentation in huijoohwee/agentic-graph. Do not edit.\nIncludes fflate:\n${license.trim()} */`
  const { outputFiles, metafile } = await build({
    absWorkingDir: directory, stdin: { contents: `export { ${PORTABLE_EXPORTS.join(', ')} } from '../index.ts'`, resolveDir: directory },
    bundle: true, write: false, metafile: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, lineLimit: 1000, legalComments: 'none', banner: { js: banner }, logLevel: 'silent',
  })
  if (Object.values(metafile.outputs).some(output => output.imports.length > 0)) throw new Error('The portable module must not import anything.')
  return outputFiles[0].text
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = await buildPortableModule()
  if (process.argv.includes('--write')) await writeFile(portableModuleUrl, text)
  else if (text !== await readFile(portableModuleUrl, 'utf8')) throw new Error('The portable module is out of date; run this script with --write.')
}
