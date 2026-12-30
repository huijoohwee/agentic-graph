import React from 'react'
import type { DirectoryPack, MapPalette } from 'agentic-geo/directory-view'
import { applyDirectoryPalette, directoryStyle } from 'agentic-geo/directory-view'
import { supportsMapWebGL } from 'agentic-geo/views'

export type DirectoryPaletteAdapter = {
  read: (element: HTMLElement) => MapPalette
  loadStyles: () => Promise<unknown>
}

type Region = 'singapore' | 'world'
type Directory = {
  pack: DirectoryPack
  credit: string
  source: string
  license: string
}

const regions = new Map<Region, Promise<Directory>>()

export function useMapWebGLAvailable(active: boolean, root: React.RefObject<HTMLElement | null>) {
  const [available, setAvailable] = React.useState(false)
  React.useLayoutEffect(() => {
    if (active && root.current) setAvailable(supportsMapWebGL(root.current.ownerDocument))
  }, [active, root])
  return available
}

async function loadDirectory(region: Region): Promise<Directory> {
  if (region === 'world') {
    const { default: json } = await import('agentic-geo/data/world/land.json?raw')
    return { pack: JSON.parse(json), credit: 'Land · Natural Earth (public domain)',
      source: 'https://www.naturalearthdata.com/', license: '' }
  }
  const [land, areas, manifest] = await Promise.all([
    import('agentic-geo/data/sg/land.json?raw'), import('agentic-geo/data/sg/planning-areas.geojson?raw'),
    import('agentic-geo/data/manifests/sg-planning-areas.json?raw'),
  ])
  const { attribution } = JSON.parse(manifest.default)
  return { pack: { ...JSON.parse(land.default), areas: JSON.parse(areas.default) },
    credit: attribution.credit, source: attribution.sourceUrl, license: attribution.licenceUrl }
}

export function directoryRegion(bounds: readonly number[] | null, city: boolean): Region {
  return city || (bounds && bounds[0] >= 103.55 && bounds[1] >= 1.13 && bounds[2] <= 104.13 && bounds[3] <= 1.49)
    ? 'singapore' : 'world'
}

export function useSceneDirectory(region: Region, active: boolean, paletteRef: React.RefObject<HTMLElement | null>, adapter: DirectoryPaletteAdapter) {
  const [data, setData] = React.useState<{ region: Region; directory: Directory } | null>(null)
  const [error, setError] = React.useState<Error | null>(null)
  const [palette, setPalette] = React.useState<MapPalette | null>(null)
  React.useEffect(() => {
    if (!active) return
    let current = true
    if (!regions.has(region)) regions.set(region, loadDirectory(region).catch(error => { regions.delete(region); throw error }))
    regions.get(region)!.then(directory => { if (current) setData({ region, directory }) },
      reason => { if (current) setError(reason) })
    return () => { current = false }
  }, [active, region])
  React.useLayoutEffect(() => {
    const element = paletteRef.current
    if (!active || !element) return
    const update = () => {
      const next = adapter.read(element)
      setPalette(previous => JSON.stringify(next) === JSON.stringify(previous) ? previous : next)
    }
    let mounted = true
    let ready = false
    adapter.loadStyles().then(() => {
      if (mounted) { ready = true; update() }
    }).catch(error => { if (mounted) setError(error) })
    const whenReady = () => { if (ready) update() }
    const observer = new MutationObserver(whenReady)
    for (let el: HTMLElement | null = element; el; el = el.parentElement) {
      observer.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })
    }
    const media = element.ownerDocument.defaultView?.matchMedia('(prefers-color-scheme: dark)')
    media?.addEventListener('change', whenReady)
    return () => { mounted = false; observer.disconnect(); media?.removeEventListener('change', whenReady) }
  }, [active, paletteRef, adapter])
  if (error) throw error
  const directory = active && data?.region === region && palette ? data.directory : null
  // Keep the initial style stable for this pack so changing theme preserves the camera.
  const initialStyle = React.useMemo(() => directory && palette ? directoryStyle(directory.pack, palette) : null, [directory])
  return React.useMemo(() => directory && palette && initialStyle ? {
    ...directory, palette, style: initialStyle,
  } : null, [directory, palette, initialStyle])
}
export type SceneDirectory = NonNullable<ReturnType<typeof useSceneDirectory>>

export function useDirectoryPalette(map: any, revision: number, directory: SceneDirectory | null) {
  React.useEffect(() => {
    if (directory && revision > 0 && map?.getLayer('district-border')) {
      applyDirectoryPalette(map, directory.pack, directory.palette)
    }
  }, [map, revision, directory])
}
