import { expect, test } from 'vitest'
import { draggedStart, nextGridBeat, snapBeat } from '../../src/model/snap'

test('beats snap to the nearest line, never before the start', () => {
  expect(snapBeat(4.6, 1)).toBe(5)
  expect(snapBeat(4.6, 4)).toBe(4)
  expect(snapBeat(4.6, null)).toBe(4.6)
  expect(snapBeat(-3, 1)).toBe(0)
  expect(snapBeat(-3, null)).toBe(0)
})

test('a small sideways movement keeps an off-grid start', () => {
  expect(draggedStart(4.3, 0.4, 1)).toBe(4.3)
  expect(draggedStart(4.3, -0.4, 1)).toBe(4.3)
})

test('a real movement lands on the grid', () => {
  expect(draggedStart(4.3, 0.9, 1)).toBe(5)
})

test('without snap the clip goes exactly where it is dragged', () => {
  expect(draggedStart(4.3, 0.4, null)).toBeCloseTo(4.7, 9)
  expect(draggedStart(1, -3, null)).toBe(0)
})

test('the next grid line ignores rounding noise', () => {
  expect(nextGridBeat(8.0000001, 4)).toBe(8)
  expect(nextGridBeat(8.5, 4)).toBe(12)
  expect(nextGridBeat(8.5, null)).toBe(8.5)
})
