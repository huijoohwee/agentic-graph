/**
 * Bundle part of this package into one browser module without imports.
 * Repositories that cannot depend on this one pin the committed file by revision and digest.
 * It carries only the design tokens behind the Office theme, so other token updates leave it unchanged.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const profilePath = new URL('../ui/design-runtime-profile.json', import.meta.url), themePath = new URL('./officeTheme.ts', import.meta.url)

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

/** `folder` is the source folder under `grph-shared/src` whose `index.ts` the module comes from. */
export const buildPortableModule = async ({ folder, exports, profile }) => {
  const directory = fileURLToPath(new URL(`../${folder}/portable/`, import.meta.url))
  const tokens = await themeTokensOnly(profile ?? JSON.parse(await readFile(profilePath, 'utf8')))
  const license = await readFile(new URL('../LICENSE', import.meta.resolve('fflate')), 'utf8')
  const banner = `/*! Generated from grph-shared/src/${folder} in huijoohwee/agentic-graph. Do not edit.\nIncludes fflate:\n${license.trim()} */`
  const { outputFiles, metafile } = await build({
    absWorkingDir: directory, stdin: { contents: `export { ${exports.join(', ')} } from '../index.ts'`, resolveDir: directory },
    bundle: true, write: false, metafile: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, lineLimit: 1000, legalComments: 'none', banner: { js: banner }, logLevel: 'silent',
    plugins: [{ name: 'theme-tokens', setup: ({ onLoad }) => onLoad({ filter: /design-runtime-profile\.json$/ }, () => ({ contents: JSON.stringify(tokens), loader: 'json' })) }],
  })
  if (Object.values(metafile.outputs).some(output => output.imports.length > 0)) throw new Error('The portable module must not import anything.')
  return outputFiles[0].text
}

/** Write the committed module with `--write`; otherwise fail when it is out of date. */
export const runPortableBuild = async (moduleUrl, text) => {
  if (process.argv.includes('--write')) await writeFile(moduleUrl, text)
  else if (text !== await readFile(moduleUrl, 'utf8')) throw new Error('The portable module is out of date; run this script with --write.')
}
