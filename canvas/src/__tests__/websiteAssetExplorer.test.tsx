import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MarkdownFileTree } from '@/features/markdown-workspace/MarkdownFileTree'
import { useSavedFrameEntries, videoFrameBundles } from '@/features/source-files/useSavedFrameEntries'
import { parseWebsiteAssetInventory, projectWebsiteAssetTree } from '@/features/source-files/useWebsiteAssetEntries'
import type { WorkspaceEntry } from '@/features/workspace-fs/types'
import { websiteSourceBundlePath } from '@/lib/websites/websitePathUtils'
import { initJsdomHarness } from '@/tests/lib/jsdomHarness'
import { readWorkspaceWebsiteAssetInventory, resolveWorkspaceWebsiteOutputRoot } from '../../viteWorkspaceMirrorReadRoots'

export async function testWebsiteAssetInventoryIsReadOnlyAndContained() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'website-asset-inventory-'))
  const docsRoot = path.join(root, 'docs')
  const websiteRoot = resolveWorkspaceWebsiteOutputRoot(docsRoot)
  const hostRoot = path.join(websiteRoot, 'example.invalid')
  const sourceUrl = 'https://media.invalid/watch?v=one'
  const bundlePath = websiteSourceBundlePath(sourceUrl, '/websites/example.invalid')
  const bundleRoot = path.join(hostRoot, bundlePath.slice('/websites/example.invalid/'.length))
  try {
    await fs.mkdir(path.join(hostRoot, 'assets'), { recursive: true })
    await fs.mkdir(path.join(bundleRoot, 'frames'), { recursive: true })
    await fs.writeFile(path.join(hostRoot, 'index.md'), '# Saved page\n')
    await fs.writeFile(path.join(hostRoot, 'assets', 'slide.png'), 'raster-bytes-stay-out-of-text')
    await fs.writeFile(path.join(hostRoot, 'assets', 'slide.ocr.txt'), 'Extracted slide text\n')
    await fs.writeFile(path.join(bundleRoot, 'source.json'), JSON.stringify({ sourceUrl }))
    await fs.writeFile(path.join(bundleRoot, 'clip.video-agent.md'), '# Clip\n')
    await fs.writeFile(path.join(bundleRoot, 'frames', 'frame-deadbeef-t1_000.png'), 'frame-bytes')
    const outside = path.join(root, 'outside.txt')
    await fs.writeFile(outside, 'outside-secret')
    await fs.symlink(outside, path.join(hostRoot, 'assets', 'escape.png'))

    const inventory = await readWorkspaceWebsiteAssetInventory({ rootAbsPath: hostRoot, websiteRootAbsPath: websiteRoot })
    const byPath = new Map(inventory.items.map(item => [item.relPath, item]))
    assert.equal(byPath.get('assets')?.kind, 'folder')
    assert.equal(byPath.get('assets/slide.png')?.text, undefined)
    assert.equal(byPath.get('assets/slide.png')?.size, Buffer.byteLength('raster-bytes-stay-out-of-text'))
    assert.equal(byPath.get('assets/slide.ocr.txt')?.text, 'Extracted slide text\n')
    assert.equal(byPath.get('assets/escape.png'), undefined)
    assert.equal(JSON.stringify(inventory).includes('raster-bytes-stay-out-of-text'), false)
    assert.equal(JSON.stringify(inventory).includes('outside-secret'), false)
    assert.equal([...byPath.keys()].some(relPath => relPath.split('/').includes('frames')), false)
    assert.equal(byPath.get(`${bundlePath.slice('/websites/example.invalid/'.length)}/source.json`)?.text, JSON.stringify({ sourceUrl }))
    await assert.rejects(readWorkspaceWebsiteAssetInventory({ rootAbsPath: docsRoot, websiteRootAbsPath: websiteRoot }), /not allowed/)
    assert.throws(() => parseWebsiteAssetInventory({ items: [{ relPath: '../escape.png', kind: 'file', updatedAtMs: 0 }] }), /Invalid website asset inventory/)
    assert.equal((await readWorkspaceWebsiteAssetInventory({ rootAbsPath: hostRoot, websiteRootAbsPath: websiteRoot, maxEntries: 1 })).truncated, true)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

export async function testWebsiteAssetProjectionUsesSharedFolderAndFrameUtilities() {
  const hostRoot = '/websites/example.invalid'
  const sourceUrl = 'https://media.invalid/watch?v=one'
  const bundlePath = websiteSourceBundlePath(sourceUrl, hostRoot)
  const bundleRelPath = bundlePath.slice(hostRoot.length + 1)
  const projected = projectWebsiteAssetTree(hostRoot, [
    { relPath: 'assets', kind: 'folder', updatedAtMs: 1 },
    { relPath: 'assets/slide.png', kind: 'file', updatedAtMs: 2, size: 4 },
    { relPath: 'assets/slide.ocr.txt', kind: 'file', updatedAtMs: 3, text: 'Extracted slide text\n' },
    { relPath: bundleRelPath, kind: 'folder', updatedAtMs: 4 },
    { relPath: `${bundleRelPath}/source.json`, kind: 'file', updatedAtMs: 5, text: JSON.stringify({ sourceUrl }) },
    { relPath: `${bundleRelPath}/clip.video-agent.md`, kind: 'file', updatedAtMs: 6, text: '# Clip\n' },
  ])
  const image = projected.find(entry => entry.path === `${hostRoot}/assets/slide.png`)
  assert.equal(image?.text, undefined)
  assert.deepEqual(image?.savedAsset, { url: `/__codebase_asset?path=${encodeURIComponent('websites/example.invalid/assets/slide.png')}` })
  assert.equal(projected.find(entry => entry.path === `${hostRoot}/assets/slide.ocr.txt`)?.text, 'Extracted slide text\n')
  assert.deepEqual(videoFrameBundles(projected, {}), [{ path: `${bundlePath}/frames`, source: sourceUrl }])

  const { dom, restore } = initJsdomHarness()
  dom.window.matchMedia = (media: string) => ({ matches: false, media, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true })
  const container = dom.window.document.createElement('section')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const expanded = new Set(['/', '/websites', hostRoot, `${hostRoot}/assets`, bundlePath, `${bundlePath}/frames`])
  const rootEntry: WorkspaceEntry = { path: '/', parentPath: null, kind: 'folder', name: '', updatedAtMs: 0 }
  function Harness() {
    const entries = useSavedFrameEntries(projected, expanded, false, '')
    return <MarkdownFileTree entries={[rootEntry, ...entries]} expandedPaths={expanded} toggleExpanded={() => {}}
      activePath={null} onSelectFile={() => {}} onSelectFolder={() => {}} />
  }
  try {
    await act(async () => { root.render(<Harness />) })
    assert.ok(container.querySelector('button[aria-label="Folder assets"]'))
    assert.ok(container.querySelector('section[aria-label="Contents of folder assets"]'))
    assert.ok(container.querySelector('button[aria-label="File slide.png"]'))
    assert.ok(container.querySelector('button[aria-label="File slide.ocr.txt"]'))
    assert.ok(container.querySelector('button[aria-label="Folder frames"]'))
    assert.equal(container.querySelector('[role="status"]')?.textContent, 'Loading saved frames…')
  } finally {
    await act(async () => { root.unmount() })
    restore()
  }
}
