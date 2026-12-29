import { describe, expect, it } from 'vitest'
import { terrainInsertionLayer } from './styleLayers'

describe('terrain layer placement', () => {
  it('places terrain below the first transportation layer and above the base map', () => {
    expect(terrainInsertionLayer([
      { id: 'background', type: 'background' },
      { id: 'park-outline', type: 'line', source: 'basemap', 'source-layer': 'park' },
      { id: 'tunnel', type: 'line', source: 'basemap', 'source-layer': 'transportation' },
      { id: 'road', type: 'line', source: 'basemap', 'source-layer': 'transportation' },
      { id: 'labels', type: 'symbol', source: 'basemap', 'source-layer': 'place' },
    ])).toBe('tunnel')
  })

  it('falls back to labels or the top when transportation layers are absent', () => {
    expect(terrainInsertionLayer([
      { id: 'base', type: 'background' },
      { id: 'labels', type: 'symbol', source: 'basemap', 'source-layer': 'place' },
    ])).toBe('labels')
    expect(terrainInsertionLayer([{ id: 'base', type: 'background' }])).toBeUndefined()
  })
})
