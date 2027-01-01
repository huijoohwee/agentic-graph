import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { buildDocumentFromMarkdown } from '../dist/document/index.js'
import { buildPortableModule, PORTABLE_EXPORTS, portableModuleUrl } from '../src/document/portable/build.mjs'

test('the portable module is current, stands alone and writes the same file', async () => {
  const committed = readFileSync(portableModuleUrl, 'utf8')
  assert.ok(committed === await buildPortableModule(), 'run node grph-shared/src/document/portable/build.mjs --write')
  assert.ok(committed.includes('Copyright (c)') && Buffer.byteLength(committed) < 120_000)
  const portable = await import(portableModuleUrl), markdown = '# One\n\n- a <ins>b</ins>\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'
  assert.deepEqual(Object.keys(portable).sort(), [...PORTABLE_EXPORTS].sort())
  assert.deepEqual(portable.buildDocumentFromMarkdown({ markdown }).bytes, buildDocumentFromMarkdown({ markdown }).bytes)
})

test('only the document folder reads or writes Word XML', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*.ts', '*.tsx', '*.mjs', '*.js'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n')
    .filter(file => file && !file.startsWith('grph-shared/src/document/') && !/(?:^|\/)__tests__\/|\.test\./.test(file))
  const copies = files.filter(file => { try { return /word\/document\.xml|wordprocessingml\/2006\/main|<w:(?:p|r|tbl|body)\b/.test(readFileSync(`${root}${file}`, 'utf8')) } catch { return false } })
  assert.deepEqual(copies, [], 'use grph-shared/document/index instead of writing Word XML here')
})
