import { describe, expect, it } from 'vitest'
import { tileElevationRange } from './terrainAnalysis'
import type { MercatorPoint } from './types'

const tile = { z: 0, x: 0, y: 0 }
const rectangle = (left: number, top: number, right: number, bottom: number) =>
  [[left, top], [right, top], [right, bottom], [left, bottom]]
    .map(([x, y]) => ({ x: x / 256, y: y / 256 }))

describe('visible elevation range', () => {
  it.each([
    ['portrait', rectangle(100, 20, 156, 236), [99, 128], [120, 19]],
    ['landscape', rectangle(20, 100, 236, 156), [128, 99], [19, 120]],
  ] as const)('excludes offscreen peaks in a %s viewport', (_name, viewport, peak, valley) => {
    const elevations = new Float32Array(256 * 256).fill(100)
    elevations[peak[1] * 256 + peak[0]] = 9000
    elevations[valley[1] * 256 + valley[0]] = -500
    elevations[128 * 256 + 128] = 250
    expect(tileElevationRange(elevations, tile, viewport)).toEqual({ min: 100, max: 250 })
  })

  it('clips rotated views to their polygon, not its bounding box', () => {
    const viewport = [[128, 20], [236, 128], [128, 236], [20, 128]]
      .map(([x, y]) => ({ x: x / 256, y: y / 256 }))
    const elevations = new Float32Array(256 * 256).fill(80)
    elevations[25 * 256 + 25] = 9000
    elevations[128 * 256 + 128] = 400
    expect(tileElevationRange(elevations, tile, viewport)).toEqual({ min: 80, max: 400 })
  })

  it('includes extrema at every visible pixel instead of skipping columns', () => {
    const elevations = new Float32Array(256 * 256).fill(100)
    elevations[100 * 256 + 101] = 1234
    elevations[101 * 256 + 102] = 5
    expect(tileElevationRange(elevations, tile, rectangle(100, 100, 104, 104)))
      .toEqual({ min: 5, max: 1234 })
  })

  it('samples the correct tile-local section across the date line', () => {
    const elevations = new Float32Array(256 * 256).fill(100)
    elevations[150 * 256 + 10] = 300
    elevations[150 * 256 + 200] = 9000
    const viewport: MercatorPoint[] = [
      { x: 0.99, y: 0.25 }, { x: 1.05, y: 0.25 },
      { x: 1.05, y: 0.5 }, { x: 0.99, y: 0.5 },
    ]
    expect(tileElevationRange(elevations, { z: 1, x: 2, y: 0 }, viewport))
      .toEqual({ min: 100, max: 300 })
  })

  it('returns no range for tiles outside the visible polygon', () => {
    expect(tileElevationRange(new Float32Array(256 * 256), tile,
      rectangle(300, 300, 400, 400))).toBeNull()
  })

  it('clips cached parent samples to the requested child during zoom', () => {
    const elevations = new Float32Array(256 * 256).fill(100)
    elevations[200 * 256 + 200] = 9000
    elevations[20 * 256 + 20] = 300
    expect(tileElevationRange(elevations, tile, rectangle(0, 0, 256, 256),
      { z: 1, x: 0, y: 0 })).toEqual({ min: 100, max: 300 })
  })
})
