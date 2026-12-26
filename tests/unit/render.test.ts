import { expect, test } from 'vitest'
import { groupCount } from '../../src/engine/render'

test('an export uses several processor cores, but fewer for a long song, to save memory', () => {
  expect(groupCount(600, 16, 16)).toBe(3)
  expect(groupCount(600, 2, 16)).toBe(2)
  expect(groupCount(600, 16, 2)).toBe(1)
  expect(groupCount(900, 16, 16)).toBe(2)
  expect(groupCount(1800, 16, 16)).toBe(1)
  expect(groupCount(7200, 16, 16)).toBe(1)
  expect(groupCount(0, 0, 16)).toBe(1)
})
