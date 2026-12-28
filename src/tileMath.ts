import type { MercatorPoint, TileCoordinate } from './types'

const MAX_LATITUDE = 85.051129
export const MAX_TERRAIN_ZOOM = 15
export const MAX_VISIBLE_TERRAIN_TILES = 256

export function terrainZoom(mapZoom: number) {
  // MapLibre's world is 512 pixels wide at zoom 0; Terrarium tiles are 256.
  return Math.min(MAX_TERRAIN_ZOOM, Math.max(0, Math.floor(mapZoom) + 1))
}

function clampLatitude(latitude: number) {
  return Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude))
}

export function lngLatToMercator(longitude: number, latitude: number): MercatorPoint {
  const radians = (clampLatitude(latitude) * Math.PI) / 180
  return {
    x: (longitude + 180) / 360,
    y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2,
  }
}

export function lngLatToTile(
  longitude: number,
  latitude: number,
  zoom: number,
): TileCoordinate & { pixelX: number; pixelY: number } {
  const scale = 2 ** zoom
  const wrappedLongitude = ((longitude + 180) % 360 + 360) % 360 - 180
  const x = ((wrappedLongitude + 180) / 360) * scale
  const latRadians = (clampLatitude(latitude) * Math.PI) / 180
  const y =
    ((1 - Math.asinh(Math.tan(latRadians)) / Math.PI) / 2) * scale
  const tileX = Math.min(scale - 1, Math.max(0, Math.floor(x)))
  const tileY = Math.min(scale - 1, Math.max(0, Math.floor(y)))

  return {
    z: zoom,
    x: tileX,
    y: tileY,
    pixelX: Math.min(255, Math.max(0, Math.floor((x - tileX) * 256))),
    pixelY: Math.min(255, Math.max(0, Math.floor((y - tileY) * 256))),
  }
}

interface BoundsLike {
  west: number
  south: number
  east: number
  north: number
}

function tileSpan(
  bounds: BoundsLike,
  zoom: number,
  limit: number,
): TileCoordinate[] | null {
  const scale = 2 ** zoom
  const east = bounds.east < bounds.west ? bounds.east + 360 : bounds.east
  const northWest = lngLatToMercator(bounds.west, bounds.north)
  const southEast = lngLatToMercator(east, bounds.south)
  const xValues: number[] = []
  const firstX = Math.floor(northWest.x * scale)
  const lastX = Math.ceil(southEast.x * scale) - 1
  const firstY = Math.max(0, Math.floor(northWest.y * scale))
  const lastY = Math.min(scale - 1, Math.ceil(southEast.y * scale) - 1)
  const rowCount = lastY - firstY + 1
  if ((lastX - firstX + 1) * rowCount > limit) return null
  for (let x = firstX; x <= lastX; x += 1) xValues.push(x)

  const tiles: TileCoordinate[] = []
  for (let y = firstY; y <= lastY; y += 1) {
    for (const x of xValues) tiles.push({ z: zoom, x, y })
  }
  return tiles
}

export function visibleTiles(
  bounds: BoundsLike,
  mapZoom: number,
  maxTiles = MAX_VISIBLE_TERRAIN_TILES,
): TileCoordinate[] {
  let zoom = terrainZoom(mapZoom)
  let tiles = tileSpan(bounds, zoom, maxTiles)

  while (!tiles && zoom > 0) {
    zoom -= 1
    tiles = tileSpan(bounds, zoom, maxTiles)
  }
  return tiles ?? [{ z: 0, x: 0, y: 0 }]
}

export function tileKey(tile: TileCoordinate) {
  const scale = 2 ** tile.z
  return `${tile.z}/${((tile.x % scale) + scale) % scale}/${tile.y}`
}

export function coveringTiles(target: TileCoordinate, available: TileCoordinate[]) {
  const keys = new Set(available.map(tileKey))
  for (let z = target.z; z >= 0; z -= 1) {
    const factor = 2 ** (target.z - z)
    const source = { z, x: Math.floor(target.x / factor), y: Math.floor(target.y / factor) }
    if (keys.has(tileKey(source))) return [{ tile: target, source }]
  }
  const descendants = available
    .filter((tile) => tile.z > target.z)
    .filter((tile) => {
      const factor = 2 ** (tile.z - target.z)
      return tileKey({
        z: target.z,
        x: Math.floor(tile.x / factor),
        y: Math.floor(tile.y / factor),
      }) === tileKey(target)
    })
    .sort((a, b) => a.z - b.z)
  const selected: { tile: TileCoordinate; source: TileCoordinate }[] = []
  for (const candidate of descendants) {
    const factor = 2 ** (candidate.z - target.z)
    const tile = {
      ...candidate,
      x: target.x * factor + ((candidate.x % factor) + factor) % factor,
    }
    if (selected.some(({ tile: parent }) => {
      const scale = 2 ** (tile.z - parent.z)
      return Math.floor(tile.x / scale) === parent.x && Math.floor(tile.y / scale) === parent.y
    })) continue
    selected.push({ tile, source: tile })
  }
  return selected
}
