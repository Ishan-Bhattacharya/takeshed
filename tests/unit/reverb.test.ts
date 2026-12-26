import { expect, test } from 'vitest'
import { reverbImpulse } from '../../src/engine/reverb'

const level = (samples: Float32Array, from: number, to: number) =>
  Math.sqrt(samples.slice(from, to).reduce((sum, x) => sum + x * x, 0) / (to - from))

test('the reverb sound fades by 60 dB over its length, and differs between the sides', () => {
  const [left, right] = reverbImpulse(2, 48_000)
  expect(left).toHaveLength(96_000)
  const drop = 20 * Math.log10(level(left, 91_200, 96_000) / level(left, 0, 4800))
  expect(drop).toBeGreaterThan(-60)
  expect(drop).toBeLessThan(-54)
  const together = left.reduce((sum, x, i) => sum + x * right[i]!, 0)
  const alone = left.reduce((sum, x) => sum + x * x, 0)
  expect(Math.abs(together / alone)).toBeLessThan(0.1)
})

test('the reverb sound is the same every time', () => {
  expect(reverbImpulse(0.5, 48_000)).toEqual(reverbImpulse(0.5, 48_000))
})
