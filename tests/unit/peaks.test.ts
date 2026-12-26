import { expect, test } from 'vitest'
import { PeakBuilder, PEAKS_PER_SEC } from '../../src/app/peaks'

test('each slice holds the loudest sample of any channel, however the audio is split up', () => {
  const perPeak = 48_000 / PEAKS_PER_SEC
  const left = new Float32Array(perPeak * 3 + 10)
  const right = new Float32Array(left.length)
  left[3] = 0.25
  right[7] = -0.75
  left[perPeak * 2] = 0.5
  right[left.length - 1] = 0.125
  for (const step of [left.length, 100, 7]) {
    const builder = new PeakBuilder()
    for (let at = 0; at < left.length; at += step) builder.add([left.subarray(at, at + step), right.subarray(at, at + step)])
    expect([...builder.finish()]).toEqual([0.75, 0, 0.5, 0.125])
  }
})

test('a long take grows without losing earlier peaks', () => {
  const builder = new PeakBuilder()
  for (let i = 0; i < 300; i++) builder.add([new Float32Array(48_000).fill(i / 300)])
  const peaks = builder.finish()
  expect(peaks).toHaveLength(300 * PEAKS_PER_SEC)
  expect(peaks[150 * PEAKS_PER_SEC]).toBeCloseTo(0.5, 5)
})
