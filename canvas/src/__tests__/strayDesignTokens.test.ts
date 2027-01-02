import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SOURCE_ROOTS = ['src', '../grph-shared/src']
const SKIPPED_DIRECTORIES = new Set(['__tests__', 'node_modules', 'dist'])
const SOURCE_FILE = /\.(?:css|mjs|js|tsx?|json)$/

const sourceFiles = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const path = join(directory, entry.name)
  if (entry.isDirectory()) return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourceFiles(path)
  return SOURCE_FILE.test(entry.name) ? [path] : []
})

/** Names that are only ever read. Nothing sets them, so the browser always uses the fallback or drops the rule. */
export const readOnlyTokens = (sources: readonly string[]): string[] => {
  const reads = new Map<string, number>()
  const mentions = new Map<string, number>()
  const add = (counts: Map<string, number>, name: string) => counts.set(name, (counts.get(name) ?? 0) + 1)
  for (const source of sources) {
    for (const [, name] of source.matchAll(/var\(\s*(--kg-[\w-]*\w)(?=\s*[,)])/g)) add(reads, name)
    for (const [name] of source.matchAll(/--kg-[\w-]*\w/g)) add(mentions, name)
  }
  return [...reads].filter(([name, count]) => mentions.get(name) === count).map(([name]) => name).sort()
}

export function testEveryDesignTokenReadHasAnOwner() {
  assert.deepEqual(readOnlyTokens(['a { color: var(--kg-missing, red); }']), ['--kg-missing'])
  assert.deepEqual(readOnlyTokens(['a { --kg-set: red; color: var(--kg-set); }']), [])
  const files = SOURCE_ROOTS.flatMap(root => sourceFiles(resolve(process.cwd(), root)))
  const stray = readOnlyTokens(files.map(file => readFileSync(file, 'utf8')))
  assert.deepEqual(stray, [], `Use a registered token or write the value: ${stray.join(', ')}`)
}
