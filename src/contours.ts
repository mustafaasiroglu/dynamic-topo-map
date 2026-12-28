export function contourInterval(zoom: number) {
  if (zoom < 9) return 200
  if (zoom < 11) return 100
  if (zoom < 13) return 50
  if (zoom < 14) return 20
  if (zoom < 15) return 10
  return 5
}
