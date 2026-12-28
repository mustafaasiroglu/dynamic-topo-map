import { describe, expect, it } from 'vitest'
import { coveringTiles, lngLatToTile, terrainZoom, tileKey, visibleTiles } from './tileMath'

describe('lngLatToTile', () => {
  it('converts the prime meridian to a Web Mercator tile', () => {
    expect(lngLatToTile(0, 0, 2)).toEqual({
      z: 2,
      x: 2,
      y: 2,
      pixelX: 0,
      pixelY: 0,
    })
  })

  it('wraps longitude and clamps polar latitudes', () => {
    const wrapped = lngLatToTile(190, 90, 3)
    expect(wrapped.x).toBe(0)
    expect(wrapped.y).toBe(0)
    expect(tileKey(wrapped)).toBe('3/0/0')
  })
})

describe('visibleTiles', () => {
  it('includes tiles on both sides of the date line', () => {
    const tiles = visibleTiles(
      { west: 170, south: -10, east: -170, north: 10 },
      1,
    )
    expect(new Set(tiles.map(({ x }) => x))).toEqual(new Set([3, 4]))
    expect(new Set(tiles.map(tileKey))).toEqual(new Set(['2/3/1', '2/0/1', '2/3/2', '2/0/2']))
  })

  it('reduces analysis zoom to keep work bounded', () => {
    const tiles = visibleTiles(
      { west: -170, south: -70, east: 170, north: 70 },
      13,
      12,
    )
    expect(tiles.length).toBeLessThanOrEqual(12)
    expect(tiles[0].z).toBeLessThan(13)
  })

  it('covers a full world without wrapping the east edge back to the west', () => {
    const tiles = visibleTiles({ west: -180, south: -80, east: 180, north: 80 }, 1)
    expect(new Set(tiles.map(({ x }) => x))).toEqual(new Set([0, 1, 2, 3]))
  })

  it('keeps wrapped world copies in their screen positions', () => {
    const tiles = visibleTiles({ west: 180, south: -10, east: 270, north: 10 }, 1)
    expect(new Set(tiles.map(({ x }) => x))).toEqual(new Set([4]))
    expect(tiles.map(tileKey)).toEqual(['2/0/1', '2/0/2'])
  })

  it('uses the 256-pixel DEM level matching MapLibre and caps requests at zoom 15', () => {
    expect(terrainZoom(10)).toBe(11)
    expect(terrainZoom(13.9)).toBe(14)
    expect(terrainZoom(14)).toBe(15)
    expect(terrainZoom(15)).toBe(15)
  })

  it('retains high resolution across a viewport needing more than 48 DEM tiles', () => {
    const longitude = (x: number) => x / 2 ** 14 * 360 - 180
    const latitude = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / 2 ** 14))) * 180 / Math.PI
    const tiles = visibleTiles({
      west: longitude(8192.1),
      east: longitude(8200.9),
      north: latitude(8192.1),
      south: latitude(8198.9),
    }, 13)
    expect(tiles).toHaveLength(63)
    expect(new Set(tiles.map((tile) => tile.z))).toEqual(new Set([14]))
  })
})

describe('coveringTiles', () => {
  it('uses the closest cached parent during zoom-in, including wrapped worlds', () => {
    const target = { z: 3, x: 8, y: 3 }
    expect(coveringTiles(target, [{ z: 1, x: 0, y: 0 }, { z: 2, x: 0, y: 1 }]))
      .toEqual([{ tile: target, source: { z: 2, x: 4, y: 1 } }])
  })

  it('keeps cached children visible during zoom-out without overlapping them', () => {
    const child = { z: 2, x: 1, y: 1 }
    const sibling = { z: 3, x: 0, y: 0 }
    expect(coveringTiles({ z: 1, x: 0, y: 0 }, [
      { z: 3, x: 2, y: 2 }, sibling, child, { z: 2, x: 3, y: 3 },
    ])).toEqual([
      { tile: child, source: child },
      { tile: sibling, source: sibling },
    ])
  })

  it('positions cached children in the requested world copy', () => {
    expect(coveringTiles({ z: 1, x: -1, y: 0 }, [{ z: 2, x: 3, y: 1 }]))
      .toEqual([{ tile: { z: 2, x: -1, y: 1 }, source: { z: 2, x: -1, y: 1 } }])
  })
})
