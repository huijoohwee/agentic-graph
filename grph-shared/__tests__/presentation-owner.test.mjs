import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('only the presentation folder reads or writes slide XML', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', '*.ts', '*.tsx', '*.mjs', '*.js'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n')
    .filter(file => file && !file.startsWith('grph-shared/src/presentation/') && !/(?:^|\/)__tests__\/|\.test\./.test(file))
  const copies = files.filter(file => { try { return /ppt\/(?:presentation|slides)|presentationml\/2006\/main|<p:(?:sld|sp|pic|cSld)\b/.test(readFileSync(`${root}${file}`, 'utf8')) } catch { return false } })
  assert.deepEqual(copies, [], 'use grph-shared/presentation/index instead of writing slide XML here')
})
