/** Produce the existing standalone spatial-review package or the standalone Game OS subpaths. */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const [destination, mode] = process.argv.slice(2)
if (!destination || (mode !== undefined && mode !== '--game-os') || process.argv.length > 4) {
  throw new Error('Pass an archive output directory and optionally --game-os.')
}
const game = mode === '--game-os'
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trimEnd()
if (git(['status', '--porcelain', '--untracked-files=normal'])) throw new Error('Package projection requires a clean committed source.')
const revision = git(['rev-parse', 'HEAD'])
const path = game ? 'grph-shared/src/game-os/index.ts' : 'grph-shared/src/spatial-review/index.ts'
const sha256 = createHash('sha256').update(readFileSync(resolve(root, path))).digest('hex')
const owner = JSON.parse(readFileSync(resolve(root, 'grph-shared/package.json'), 'utf8'))
const manifest = game ? {
  name: owner.name, version: owner.version, private: true, type: 'module',
  description: 'Internal projection of the Graph-owned Game OS runtime and storage.',
  exports: Object.fromEntries(['./game-os', './game-os/index'].map(key => [key, owner.exports[key]])),
  files: ['dist', 'ASSET-LICENSES.md'],
} : {
  name: '@agentic-graph/spatial-review', version: '0.1.0', private: true, type: 'module',
  description: 'Internal projection of the Graph-owned pure spatial review policy.',
  exports: { '.': { types: './index.d.ts', import: './index.js', default: './index.js' } },
  files: ['index.js', 'index.d.ts'],
}
manifest.source = { repository: 'github.com/huijoohwee/agentic-graph', revision, path, sha256 }
execFileSync('npm', ['--prefix', 'grph-shared', 'run', 'build'], { cwd: root, stdio: 'inherit' })
const staging = mkdtempSync(resolve(tmpdir(), 'agentic-graph-package-'))
try {
  writeFileSync(resolve(staging, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  if (game) {
    const sources = git(['ls-tree', '-r', '--name-only', revision, '--', 'grph-shared/src/game-os', 'grph-shared/src/hash/stringHash.ts'])
    for (const file of sources.split('\n').filter(file => file.endsWith('.ts'))) {
      const module = file.slice('grph-shared/src/'.length, -3)
      for (const suffix of ['.js', '.d.ts']) {
        const relative = 'dist/' + module + suffix
        mkdirSync(dirname(resolve(staging, relative)), { recursive: true })
        copyFileSync(resolve(root, 'grph-shared', relative), resolve(staging, relative))
      }
    }
    copyFileSync(resolve(root, 'grph-shared/src/game-os/ASSET-LICENSES.md'), resolve(staging, 'ASSET-LICENSES.md'))
    // Import both advertised paths in isolation, so new external runtime dependencies fail packaging.
    execFileSync(process.execPath, ['--input-type=module', '-e',
      "await import('grph-shared/game-os'); await import('grph-shared/game-os/index')"], { cwd: staging })
  } else {
    for (const file of ['index.js', 'index.d.ts']) {
      copyFileSync(resolve(root, 'grph-shared/dist/spatial-review', file), resolve(staging, file))
    }
  }
  mkdirSync(resolve(destination), { recursive: true })
  execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', resolve(destination)], { cwd: staging, stdio: 'inherit' })
} finally {
  rmSync(staging, { recursive: true, force: true })
}
