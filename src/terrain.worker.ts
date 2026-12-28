/// <reference lib="webworker" />

import { tileElevationRange } from './terrainAnalysis'
import { MAX_VISIBLE_TERRAIN_TILES, tileKey } from './tileMath'
import type { MercatorPoint, TileCoordinate } from './types'

const TILE_SIZE = 256
const CACHE_LIMIT = MAX_VISIBLE_TERRAIN_TILES + 32
const cache = new Map<string, Float32Array>()
const pendingTiles = new Map<string, Promise<Float32Array>>()

type RequestMessage =
  | { id: number; type: 'analyze'; tiles: TileCoordinate[]; viewport: MercatorPoint[] }
  | { id: number; type: 'texture'; tile: TileCoordinate }
  | {
      id: number
      type: 'sample'
      tile: TileCoordinate
      pixelX: number
      pixelY: number
    }

function remember(key: string, elevations: Float32Array) {
  cache.delete(key)
  cache.set(key, elevations)
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
}

async function fetchTile(key: string) {
  const response = await fetch(
    `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`,
  )
  if (!response.ok) throw new Error(`Terrain tile unavailable (${response.status})`)
  const bitmap = await createImageBitmap(await response.blob())
  const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Canvas rendering is not supported')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const pixels = context.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data
  const elevations = new Float32Array(TILE_SIZE * TILE_SIZE)

  for (let index = 0; index < elevations.length; index += 1) {
    const offset = index * 4
    elevations[index] =
      pixels[offset] * 256 + pixels[offset + 1] + pixels[offset + 2] / 256 - 32768
  }
  remember(key, elevations)
  return elevations
}

async function loadTile(tile: TileCoordinate) {
  const key = tileKey(tile)
  const cached = cache.get(key)
  if (cached) {
    remember(key, cached)
    return cached
  }
  const pending = pendingTiles.get(key)
  if (pending) return pending

  const request = fetchTile(key)
  pendingTiles.set(key, request)
  try {
    return await request
  } finally {
    pendingTiles.delete(key)
  }
}

function analyze(tiles: TileCoordinate[], viewport: MercatorPoint[]) {
  const sources = tiles.map((tile) => {
    for (let z = tile.z; z >= 0; z -= 1) {
      const factor = 2 ** (tile.z - z)
      const source = { z, x: Math.floor(tile.x / factor), y: Math.floor(tile.y / factor) }
      const elevations = cache.get(tileKey(source))
      if (elevations) return { source, elevations }
    }
    return null
  })
  if (!sources.every((source) => source !== null)) return null
  let min = Infinity
  let max = -Infinity
  sources.forEach(({ source, elevations }, index) => {
    const range = tileElevationRange(elevations, source, viewport, tiles[index])
    if (range) {
      min = Math.min(min, range.min)
      max = Math.max(max, range.max)
    }
  })
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    throw new Error('No visible elevation samples found')
  }
  return { min: Math.max(0, Math.round(min)), max: Math.max(0, Math.round(max)) }
}

async function texture(tile: TileCoordinate) {
  const elevations = await loadTile(tile)
  const pixels = new Uint8Array(TILE_SIZE * TILE_SIZE * 4)
  for (let index = 0; index < elevations.length; index += 1) {
    const value = elevations[index] + 32768
    pixels[index * 4] = Math.floor(value / 256)
    pixels[index * 4 + 1] = Math.floor(value % 256)
    pixels[index * 4 + 2] = Math.round((value % 1) * 256)
    pixels[index * 4 + 3] = 255
  }
  return pixels
}

self.onmessage = async ({ data }: MessageEvent<RequestMessage>) => {
  try {
    let result: unknown
    if (data.type === 'analyze') result = await analyze(data.tiles, data.viewport)
    if (data.type === 'texture') result = await texture(data.tile)
    if (data.type === 'sample') {
      const elevations = await loadTile(data.tile)
      result = elevations[data.pixelY * TILE_SIZE + data.pixelX]
    }
    const transfer = result instanceof Uint8Array ? [result.buffer] : []
    self.postMessage({ id: data.id, result }, { transfer })
  } catch (error) {
    self.postMessage({
      id: data.id,
      error: error instanceof Error ? error.message : 'Terrain processing failed',
    })
  }
}

export {}
