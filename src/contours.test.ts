import { describe, expect, it } from 'vitest'
import { contourInterval } from './contours'

describe('contour spacing', () => {
  it.each([
    [8.9, 200], [9, 100], [11, 50], [13, 20], [14, 10],
    [15, 5], [15.99, 5], [16, 2], [16.99, 2], [17, 1],
  ])('selects a %s zoom interval of %s metres', (zoom, interval) => {
    expect(contourInterval(zoom)).toBe(interval)
  })
})
