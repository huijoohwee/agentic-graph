export type GeospatialFitRequest = {
  mode: 'data' | 'selection'
} | {
  mode: 'currentLocation'
  lat: number
  lng: number
  zoom?: number
} | {
  mode: 'bounds'
  bounds: readonly [number, number, number, number]
}

export type GeospatialViewMode = import('grph-shared/geospatial/events').GeospatialViewMode

export type GeospatialInteractionMode = 'always' | 'holdSpace'
