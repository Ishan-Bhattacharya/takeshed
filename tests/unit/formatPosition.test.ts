import { expect, test } from 'vitest'
import { formatPosition } from '../../src/ui/formatPosition'

test('shows bar, beat and time', () => {
  expect(formatPosition(0, 120, 4)).toBe('1.1  0:00.0')
  expect(formatPosition(4, 120, 4)).toBe('3.1  0:04.0')
  expect(formatPosition(61.55, 120, 4)).toBe('31.4  1:01.5')
})

test('rounding error never shows the previous beat', () => {
  for (let beat = 0; beat < 400; beat++) {
    expect(formatPosition((beat * 60) / 133, 133, 4)).toMatch(new RegExp(`^${Math.floor(beat / 4) + 1}\\.${(beat % 4) + 1} `))
  }
})
