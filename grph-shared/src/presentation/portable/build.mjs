/**
 * Bundle the slide layout, lint, preview and PowerPoint writer into one browser module without imports.
 * Repositories that cannot depend on this one pin the committed file by revision and digest.
 * It carries only the design tokens behind the slide theme, so other token updates leave it unchanged.
 * Run `node grph-shared/src/presentation/portable/build.mjs --write` after changing the presentation sources.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const directory = fileURLToPath(new URL('.', import.meta.url))
export const PORTABLE_EXPORTS = ['buildPresentationArtifactFromDeck', 'buildSlideDeckSpec', 'lintSlideDeck', 'readSlideParagraphs', 'renderSlideDeckSvg']
export const portableModuleUrl = new URL('./presentation.mjs', import.meta.url)

const profilePath = new URL('../../ui/design-runtime-profile.json', import.meta.url), themePath = new URL('../../office/officeTheme.ts', import.meta.url)

const themeTokensOnly = async profile => {
  const needed = [...(await readFile(themePath, 'utf8')).matchAll(/: '(--[\w-]+)'/g)].map(match => match[1]), values = {}
  for (const token of needed) {
    if (values[token]) continue
    values[token] = profile.values[token]
    const reference = /^var\((--[\w-]+)\)$/.exec(values[token]?.[0] ?? '')?.[1]
    if (reference) needed.push(reference)
  }
  return { values }
}

export const buildPortableModule = async profile => {
  const tokens = await themeTokensOnly(profile ?? JSON.parse(await readFile(profilePath, 'utf8')))
  const license = await readFile(new URL('../LICENSE', import.meta.resolve('fflate')), 'utf8')
  const banner = `/*! Generated from grph-shared/src/presentation in huijoohwee/agentic-graph. Do not edit.\nIncludes fflate:\n${license.trim()} */`
  const { outputFiles, metafile } = await build({
    absWorkingDir: directory, stdin: { contents: `export { ${PORTABLE_EXPORTS.join(', ')} } from '../index.ts'`, resolveDir: directory },
    bundle: true, write: false, metafile: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, lineLimit: 1000, legalComments: 'none', banner: { js: banner }, logLevel: 'silent',
    plugins: [{ name: 'theme-tokens', setup: ({ onLoad }) => onLoad({ filter: /design-runtime-profile\.json$/ }, () => ({ contents: JSON.stringify(tokens), loader: 'json' })) }],
  })
  if (Object.values(metafile.outputs).some(output => output.imports.length > 0)) throw new Error('The portable module must not import anything.')
  return outputFiles[0].text
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = await buildPortableModule()
  if (process.argv.includes('--write')) await writeFile(portableModuleUrl, text)
  else if (text !== await readFile(portableModuleUrl, 'utf8')) throw new Error('The portable module is out of date; run this script with --write.')
}
