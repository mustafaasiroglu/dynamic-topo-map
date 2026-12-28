import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface WorkerScope {
  onmessage: ((event: MessageEvent) => Promise<void>) | null
  postMessage: ReturnType<typeof vi.fn>
}

function terrariumPixels(base: number, peak: number) {
  const pixels = new Uint8ClampedArray(256 * 256 * 4)
  for (let index = 0; index < 256 * 256; index += 1) {
    const height = (index === 20 * 256 + 20 ? peak : base) + 32768
    pixels[index * 4] = Math.floor(height / 256)
    pixels[index * 4 + 1] = Math.floor(height % 256)
    pixels[index * 4 + 2] = Math.round((height % 1) * 256)
    pixels[index * 4 + 3] = 255
  }
  return pixels
}

describe('terrain worker viewport analysis', () => {
  let scope: WorkerScope
  let pixels: Uint8ClampedArray
  const fetchMock = vi.fn()
  const viewport = [
    { x: 0, y: 0 }, { x: 0.5, y: 0 },
    { x: 0.5, y: 0.5 }, { x: 0, y: 0.5 },
  ]

  beforeEach(async () => {
    vi.resetModules()
    scope = { onmessage: null, postMessage: vi.fn() }
    pixels = terrariumPixels(100, 300.5)
    fetchMock.mockReset().mockResolvedValue({ ok: true, blob: async () => new Blob() })
    vi.stubGlobal('self', scope)
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('createImageBitmap', async () => ({ close() {} }))
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() {
        return { drawImage() {}, getImageData: () => ({ data: pixels }) }
      }
    })
    await import('./terrain.worker')
  })

  afterEach(() => vi.unstubAllGlobals())

  async function send(data: object) {
    await scope.onmessage!(new MessageEvent('message', { data: { id: 1, ...data } }))
    return scope.postMessage.mock.lastCall![0]
  }

  it('immediately reuses cached parent DEMs during zoom and refines when child data arrives', async () => {
    await send({ type: 'texture', tile: { z: 0, x: 0, y: 0 } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((await send({ type: 'analyze', tiles: [{ z: 1, x: 0, y: 0 }], viewport })).result)
      .toEqual({ min: 100, max: 301 })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    pixels = terrariumPixels(200, 600)
    await send({ type: 'texture', tile: { z: 1, x: 0, y: 0 } })
    expect((await send({ type: 'analyze', tiles: [{ z: 1, x: 0, y: 0 }], viewport })).result)
      .toEqual({ min: 200, max: 600 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not block range analysis on network requests for uncached areas', async () => {
    expect(await send({ type: 'analyze', tiles: [{ z: 0, x: 0, y: 0 }], viewport }))
      .toEqual({ id: 1, result: null })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('preserves fractional Terrarium heights in reusable GPU texture bytes', async () => {
    const response = await send({ type: 'texture', tile: { z: 0, x: 0, y: 0 } })
    const offset = (20 * 256 + 20) * 4
    expect([...response.result.slice(offset, offset + 4)]).toEqual([129, 44, 128, 255])
    expect(scope.postMessage.mock.lastCall![1]).toEqual({ transfer: [response.result.buffer] })
  })

  it('fetches detailed zoom 15 elevations directly from the Terrarium service', async () => {
    const tile = { z: 15, x: 19022, y: 12285 }
    await send({ type: 'texture', tile })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/15/19022/12285.png',
    )
    expect((await send({ type: 'sample', tile, pixelX: 20, pixelY: 20 })).result)
      .toBe(300.5)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports terrain download failures explicitly', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503 })
    expect(await send({ type: 'texture', tile: { z: 0, x: 0, y: 0 } }))
      .toEqual({ id: 1, error: 'Terrain tile unavailable (503)' })
  })
})
