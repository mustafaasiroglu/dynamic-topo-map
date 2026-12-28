import type {
  CustomLayerInterface,
  CustomRenderMethodInput,
  Map as MapLibreMap,
} from 'maplibre-gl'
import { getPalette } from './palettes'
import { TerrainClient } from './terrainClient'
import { fragmentShader, vertexShader } from './terrainShaders'
import { coveringTiles, lngLatToMercator, MAX_VISIBLE_TERRAIN_TILES, tileKey, visibleTiles } from './tileMath'
import { contourInterval } from './contours'
import type { ElevationRange, LayerMode, MercatorPoint, PaletteId, TileCoordinate } from './types'

type GL = WebGLRenderingContext | WebGL2RenderingContext
interface Viewport {
  key: string
  polygon: MercatorPoint[]
  tiles: TileCoordinate[]
}
interface Callbacks {
  range: (range: ElevationRange) => void
  status: (status: 'loading' | 'ready' | 'error') => void
}

function compileShader(gl: GL, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('Unable to create terrain shader')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`Terrain shader compilation failed: ${message}`)
  }
  return shader
}

function rgb(hex: string) {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
}

export class TerrainLayer implements CustomLayerInterface {
  readonly id = 'dynamic-terrain'
  readonly type = 'custom'
  readonly renderingMode = '2d'
  private map?: MapLibreMap
  private program?: WebGLProgram
  private buffer?: WebGLBuffer
  private uniforms = new Map<string, WebGLUniformLocation | null>()
  private textures = new Map<string, { tile: TileCoordinate; texture: WebGLTexture }>()
  private uploads = new Map<string, { tile: TileCoordinate; pixels: Uint8Array<ArrayBuffer> }>()
  private pending = new Set<string>()
  private failed = new Set<string>()
  private viewport?: Viewport
  private analyzing = false
  private analyzedKey?: string
  private lastAnalysis = 0
  private range: ElevationRange = { min: 0, max: 4000 }
  private targetRange = this.range
  private lastFrame = 0
  private palette: PaletteId = 'basic'
  private mode: LayerMode = 'dynamic'
  private contours = true
  private disposed = false
  private client: TerrainClient
  private callbacks: Callbacks

  constructor(client: TerrainClient, callbacks: Callbacks) {
    this.client = client
    this.callbacks = callbacks
  }

  setSettings(palette: PaletteId, mode: LayerMode, contours: boolean) {
    this.palette = palette
    this.mode = mode
    this.contours = contours
    this.map?.triggerRepaint()
  }

  onAdd(map: MapLibreMap, gl: GL) {
    this.map = map
    try {
      const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexShader)
      const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentShader)
      const program = gl.createProgram()
      if (!program) throw new Error('Unable to create terrain program')
      this.program = program
      gl.attachShader(program, vertex)
      gl.attachShader(program, fragment)
      gl.linkProgram(program)
      gl.deleteShader(vertex)
      gl.deleteShader(fragment)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(`Terrain shader linking failed: ${gl.getProgramInfoLog(program)}`)
      }
      const buffer = gl.createBuffer()
      if (!buffer) throw new Error('Unable to create terrain geometry')
      this.buffer = buffer
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
      for (const name of [
        'matrix', 'tile', 'texture', 'dem', 'range', 'stops[0]', 'stopCount', 'zero', 'mode', 'meters', 'contourInterval', 'pixelStep',
      ]) {
        this.uniforms.set(name, gl.getUniformLocation(program, `u_${name}`))
      }
    } catch (error) {
      this.callbacks.status('error')
      throw error
    }
  }

  private readViewport(): Viewport {
    const map = this.map!
    const { clientWidth: width, clientHeight: height } = map.getContainer()
    const corners = [[0, 0], [width, 0], [width, height], [0, height]]
      .map(([x, y]) => map.unproject([x, y]))
    const polygon = corners.map(({ lng, lat }) => lngLatToMercator(lng, lat))
    const tiles = visibleTiles({
      west: Math.min(...corners.map(({ lng }) => lng)),
      east: Math.max(...corners.map(({ lng }) => lng)),
      south: Math.min(...corners.map(({ lat }) => lat)),
      north: Math.max(...corners.map(({ lat }) => lat)),
    }, map.getZoom())
    return { key: JSON.stringify([polygon, tiles[0]?.z]), polygon, tiles }
  }

  private analyze(now: number) {
    const viewport = this.viewport!
    if (this.analyzing || this.analyzedKey === viewport.key) return
    if (now - this.lastAnalysis < 50) {
      this.map?.triggerRepaint()
      return
    }
    this.analyzing = true
    this.analyzedKey = viewport.key
    this.lastAnalysis = now
    this.callbacks.status('loading')
    void this.client.analyze(viewport.tiles, viewport.polygon).then((range) => {
      if (this.disposed || !range) return
      this.targetRange = range
      this.callbacks.range(range)
      this.callbacks.status(this.failed.size ? 'error' : 'ready')
    }).catch((error: unknown) => {
      if (this.disposed || viewport.key !== this.viewport?.key) return
      console.error('Visible terrain analysis failed', error)
      this.callbacks.status('error')
    }).finally(() => {
      this.analyzing = false
      if (!this.disposed) this.map?.triggerRepaint()
    })
  }

  private loadTextures() {
    for (const tile of this.viewport!.tiles) {
      if (this.pending.size >= 6) break
      const key = tileKey(tile)
      if (this.textures.has(key) || this.uploads.has(key) || this.pending.has(key) || this.failed.has(key)) continue
      this.pending.add(key)
      void this.client.texture(tile).then((pixels) => {
        if (this.disposed) return
        this.uploads.set(key, { tile, pixels })
        this.analyzedKey = undefined
      }).catch((error: unknown) => {
        if (this.disposed) return
        this.failed.add(key)
        console.error('Terrain texture loading failed', error)
        this.callbacks.status('error')
      }).finally(() => {
        this.pending.delete(key)
        if (!this.disposed) this.map?.triggerRepaint()
      })
    }
  }

  private uploadTextures(gl: GL) {
    for (const [key, { tile, pixels }] of this.uploads) {
      const texture = gl.createTexture()
      if (!texture) {
        this.failed.add(key)
        this.callbacks.status('error')
        console.error('Unable to create terrain texture')
        continue
      }
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      this.textures.set(key, { tile, texture })
    }
    this.uploads.clear()
  }

  render(gl: GL, options: CustomRenderMethodInput) {
    if (!this.program || !this.buffer) return
    const now = performance.now()
    const viewport = this.readViewport()
    if (viewport.key !== this.viewport?.key) this.failed.clear()
    this.viewport = viewport
    this.uploadTextures(gl)
    this.analyze(now)
    this.loadTextures()
    const amount = 1 - Math.exp(-Math.min(64, now - (this.lastFrame || now)) / 100)
    this.lastFrame = now
    const delta = Math.max(
      Math.abs(this.range.min - this.targetRange.min),
      Math.abs(this.range.max - this.targetRange.max),
    )
    this.range = delta < 0.1 ? this.targetRange : {
      min: this.range.min + (this.targetRange.min - this.range.min) * amount,
      max: this.range.max + (this.targetRange.max - this.range.max) * amount,
    }
    if (delta >= 0.1) this.map?.triggerRepaint()

    gl.useProgram(this.program)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    const position = gl.getAttribLocation(this.program, 'a_position')
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    const uniform = (name: string) => this.uniforms.get(name)!
    gl.uniformMatrix4fv(uniform('matrix'), false, options.defaultProjectionData.mainMatrix)
    gl.uniform2f(uniform('range'), this.range.min, this.range.max)
    const palette = getPalette(this.palette)
    gl.uniform3fv(uniform('stops[0]'), Array.from({ length: 6 }, (_, index) =>
      rgb(palette.stops[Math.min(index, palette.stops.length - 1)]),
    ).flat())
    gl.uniform1f(uniform('stopCount'), palette.stops.length)
    const zero = palette.zeroColor ? rgb(palette.zeroColor) : [0, 0, 0]
    gl.uniform4f(uniform('zero'), zero[0], zero[1], zero[2], palette.zeroColor ? 1 : 0)
    gl.uniform1i(uniform('mode'), ['dynamic', 'hillshade', 'combined', 'slope', 'aspect'].indexOf(this.mode))
    gl.uniform1f(uniform('contourInterval'), this.contours ? contourInterval(this.map!.getZoom()) : 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.uniform1i(uniform('dem'), 0)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    const available = [...this.textures.values()].map(({ tile }) => tile)
    for (const target of viewport.tiles) {
      for (const { tile, source } of coveringTiles(target, available)) {
        const key = tileKey(source)
        const entry = this.textures.get(key)!
        this.textures.delete(key)
        this.textures.set(key, entry)
        const scale = 2 ** tile.z
        const factor = 2 ** (tile.z - source.z)
        gl.bindTexture(gl.TEXTURE_2D, entry.texture)
        gl.uniform3f(uniform('tile'), tile.x / scale, tile.y / scale, 1 / scale)
        gl.uniform3f(uniform('texture'), tile.x / factor - source.x, tile.y / factor - source.y, 1 / factor)
        const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (source.y + 0.5) / 2 ** source.z)))
        gl.uniform1f(uniform('meters'), Math.max(0.01, Math.cos(latitude) * 40_075_016.686 / (256 * 2 ** source.z)))
        gl.uniform1f(uniform('pixelStep'), 2 ** (source.z - this.map!.getZoom() - 1) / 256)
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
    }
    gl.disableVertexAttribArray(position)
    while (this.textures.size > MAX_VISIBLE_TERRAIN_TILES + 32) {
      const key = this.textures.keys().next().value!
      gl.deleteTexture(this.textures.get(key)!.texture)
      this.textures.delete(key)
    }
  }

  onRemove(_map: MapLibreMap, gl: GL) {
    this.disposed = true
    for (const { texture } of this.textures.values()) gl.deleteTexture(texture)
    this.textures.clear()
    this.uploads.clear()
    if (this.buffer) gl.deleteBuffer(this.buffer)
    if (this.program) gl.deleteProgram(this.program)
  }
}
