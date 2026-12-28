import type { ElevationRange, MercatorPoint, TileCoordinate } from './types'

const SIZE = 256

export function tileElevationRange(
  elevations: Float32Array,
  tile: TileCoordinate,
  viewport: readonly MercatorPoint[],
  clip: TileCoordinate = tile,
): ElevationRange | null {
  const scale = 2 ** tile.z
  const polygon = viewport.map(({ x, y }) => ({
    x: (x * scale - tile.x) * SIZE,
    y: (y * scale - tile.y) * SIZE,
  }))
  const clipScale = 2 ** (tile.z - clip.z)
  const left = (clip.x * clipScale - tile.x) * SIZE
  const top = (clip.y * clipScale - tile.y) * SIZE
  const right = left + clipScale * SIZE
  const bottom = top + clipScale * SIZE
  const firstRow = Math.max(0, Math.ceil(Math.max(top, Math.min(...polygon.map(({ y }) => y))) - 0.5))
  const lastRow = Math.min(255, Math.floor(Math.min(bottom, Math.max(...polygon.map(({ y }) => y))) - 0.5))
  let min = Infinity
  let max = -Infinity

  for (let y = firstRow; y <= lastRow; y += 1) {
    const scanY = y + 0.5
    const crossings: number[] = []
    for (let index = 0; index < polygon.length; index += 1) {
      const start = polygon[index]
      const end = polygon[(index + 1) % polygon.length]
      if ((start.y <= scanY && end.y > scanY) || (end.y <= scanY && start.y > scanY)) {
        crossings.push(start.x + ((scanY - start.y) / (end.y - start.y)) * (end.x - start.x))
      }
    }
    if (crossings.length < 2) continue
    const firstColumn = Math.max(0, Math.ceil(Math.max(left, Math.min(...crossings)) - 0.5))
    const lastColumn = Math.min(255, Math.floor(Math.min(right, Math.max(...crossings)) - 0.5))
    for (let x = firstColumn; x <= lastColumn; x += 1) {
      const elevation = elevations[y * SIZE + x]
      if (elevation < min) min = elevation
      if (elevation > max) max = elevation
    }
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null
}
