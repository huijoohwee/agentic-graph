import React from 'react'
import type { Feature, FeatureCollection } from 'geojson'
import { renderSvgView, svgGeometry } from 'agentic-geo/svg-view'
import type { SvgMapLayer, SvgMapPlace } from 'agentic-geo/svg-view'
import { bindMapLibreCanvasSemanticOwner, type MapLibreCanvasSemanticOwner } from './mapLibreCanvasSemanticOwner.js'
import { directorySvgLayers } from 'agentic-geo/directory-view'
import { readCityGeoOverlay, subscribeCityGeoOverlay } from '../../cityGeoOverlay.js'
import { regionalPoiFeatureCollection } from '../../regionalPoiMapLibreProjection.js'
import type { SceneDirectory } from './sceneDirectory.js'
import { UI_THEME_TOKENS } from 'grph-shared/ui/themeTokens'

export function DirectoryAttribution({ directory }: { directory: SceneDirectory }) {
  return (
    <aside className={`absolute bottom-0 right-0 z-10 max-w-full px-2 text-xs ${UI_THEME_TOKENS.panel.overlayBg} ${UI_THEME_TOKENS.text.secondary}`}>
      <a href={directory.source} title={directory.credit} target="_blank" rel="noreferrer">
        {directory.license ? 'Natural Earth · URA Master Plan 2019' : directory.credit}
      </a>
      {directory.license ? <> · <a href={directory.license} target="_blank" rel="noreferrer">Singapore Open Data Licence</a></> : null}
    </aside>
  )
}

export function SvgSceneMap({
  featureCollection, selectedFeatureCollection, className, semanticMediaOwner, onSelect, directory, city, onParcelSelect,
}: {
  directory: SceneDirectory
  city: boolean
  onParcelSelect: (id: string) => void
  featureCollection: FeatureCollection
  selectedFeatureCollection: FeatureCollection
  className: string
  semanticMediaOwner?: MapLibreCanvasSemanticOwner | null
  onSelect: (feature: Feature) => void
}): React.ReactElement {
  const ref = React.useRef<HTMLDivElement>(null)
  const onSelectRef = React.useRef(onSelect)
  React.useLayoutEffect(() => { onSelectRef.current = onSelect }, [onSelect])
  const citySnapshot = React.useSyncExternalStore(subscribeCityGeoOverlay, readCityGeoOverlay, readCityGeoOverlay)
  const profile = city && citySnapshot.active ? citySnapshot.profile?.regionalPoiProfile : null
  const regional = React.useMemo(() => profile ? regionalPoiFeatureCollection(profile).features : [], [profile])
  const background = React.useMemo(() => directorySvgLayers(directory.pack, directory.palette), [directory])
  const model = React.useMemo(() => {
    const selected = new Set(selectedFeatureCollection.features.map(feature => String(feature.id ?? feature.properties?.id ?? '')))
    const places: SvgMapPlace[] = []
    const layers: SvgMapLayer[] = []
    const targets = new Map<string, Feature>()
    const features: Feature[] = [...featureCollection.features, ...regional]
    for (const [index, feature] of features.entries()) {
      const { places: points, lines, polygons } = svgGeometry(feature.geometry)
      const id = String(feature.id ?? feature.properties?.id ?? '')
      const active = Boolean(id && selected.has(id)) || !!feature.properties?.kgRegionalPoiId && feature.properties.kgRegionalPoiId === citySnapshot.selectedParcelId
      const label = String(feature.properties?.kgRegionalPoiLabel ?? feature.properties?.label ?? feature.properties?.name ?? (id || 'Map point'))
      for (const [pointIndex, point] of points.entries()) {
        const key = points.length === 1 && id ? id : 'point-' + index + '-' + pointIndex
        places.push({ id: key, label, point, selected: active, selectable: Boolean(id) })
        if (id) targets.set(key, feature)
      }
      if (lines.length || polygons.length) layers.push({ lines, polygons,
        fill: active ? 'var(--kg-accent-soft-bg)' : 'var(--kg-surface-bg)',
        stroke: active ? 'var(--kg-accent)' : 'var(--kg-text-secondary)', strokeWidth: active ? 3 : 2 })
    }
    return { places, layers: [...background, ...layers], targets }
  }, [featureCollection, selectedFeatureCollection, background, regional, citySnapshot.selectedParcelId])
  React.useLayoutEffect(() => {
    const host = ref.current
    if (!host) return
    let detach: void | (() => void)
    function draw() {
      if (!host) return
      const focused = host.contains(host.ownerDocument.activeElement)
        ? host.ownerDocument.activeElement?.getAttribute('data-place-id') : null
      const svg = renderSvgView(host.ownerDocument, {
        label: 'Offline directory', width: host.clientWidth || 640, height: host.clientHeight || 360,
        water: directory.palette.water, pointFill: 'var(--kg-text-primary)',
        pointOutline: 'var(--kg-surface-bg)', selectedFill: 'var(--kg-accent)',
        ...model, onSelect: model.targets.size ? id => {
          const feature = model.targets.get(id)
          if (feature?.properties?.kgRegionalPoiId) onParcelSelect(feature.properties.kgRegionalPoiId)
          else if (feature) onSelectRef.current(feature)
        } : undefined,
      })
      detach?.()
      host.replaceChildren(svg)
      detach = bindMapLibreCanvasSemanticOwner({ getCanvas: () => svg }, semanticMediaOwner)
      if (focused) {
        for (const pin of Array.from(svg.querySelectorAll<SVGGElement>('[data-place-id]'))) {
          if (pin.getAttribute('data-place-id') === focused) { pin.focus({ preventScroll: true }); break }
        }
      }
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(host)
    return () => { observer.disconnect(); detach?.() }
  }, [model, semanticMediaOwner, directory, onParcelSelect])
  return <div ref={ref} className={className} data-geo-renderer="svg" />
}
