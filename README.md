# TopoScope

A browser-only topographic map whose elevation colors adapt to the visible
viewport. Zooming or panning recalculates the local minimum and maximum so both
subtle relief and large mountain ranges retain useful contrast.

## Features

- Dynamic elevation, hillshade, combined relief, slope, and aspect views
- Seven selectable color palettes
- Istanbul default view and an on-demand current-location control
- Live cursor elevation and a pixel-clipped elevation range for the actual
  viewport, including portrait, landscape, and rotated views
- GPU elevation coloring with smooth range transitions while zooming and
  panning, without regenerating tile images when the range or palette changes
- Optional contour lines derived from the same DEM, with spacing that adjusts
  from 200 m to 1 m as the map is zoomed in
- Mouse, keyboard, and touch navigation through MapLibre GL JS
- DEM decoding and visible-range analysis in a Web Worker
- Responsive, accessible controls with no accounts, cookies, or telemetry
- Static GitHub Pages deployment with no backend

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Validation commands:

```bash
npm run lint
npm test
npm run build
```

## Data

The basemap is provided by [OpenFreeMap](https://openfreemap.org/). Elevation
comes from the public [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
Terrarium dataset. Tile requests go directly from the browser to those
providers; TopoScope has no server and does not collect user data.
Terrarium tiles are requested up to zoom 15, with coarser cached tiles used
temporarily while detailed tiles load. The map can zoom to level 17 by enlarging
the zoom 15 data; this does not add terrain detail. Close-up contours at 2 m
and 1 m intervals interpolate the same elevations, not new measurements.
Contours are interpolated visualizations, not surveyed lines: actual horizontal
and vertical accuracy depends on the source data and location, and larger
viewports may use a lower tile zoom to keep work bounded. Contours are shown
above sea level only.

## Deployment

The included GitHub Actions workflow builds and deploys `dist` to GitHub Pages
on pushes to `main`. Enable **GitHub Actions** as the Pages source in the
repository settings. The production build uses relative asset URLs and can also
be hosted by any static file server.
