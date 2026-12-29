import type { Map as MapLibreMap } from 'maplibre-gl'

export function terrainInsertionLayer(layers: ReturnType<MapLibreMap['getStyle']>['layers']) {
  return layers.find((layer) =>
    'source-layer' in layer && layer['source-layer'] === 'transportation',
  )?.id ?? layers.find((layer) => layer.type === 'symbol')?.id
}
