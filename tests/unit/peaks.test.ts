import { expect, test } from 'vitest'
import { computePeaks, PEAKS_PER_SEC } from '../../src/app/peaks'

function fakeBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer {
  const length = channels[0]!.length
  return {
    length,
    sampleRate,
    duration: length / sampleRate,
    numberOfChannels: channels.length,
    getChannelData: (i: number) => channels[i]!,
  } as unknown as AudioBuffer
}

test('each slice holds the loudest sample of any channel', async () => {
  const left = new Float32Array(2000)
  const right = new Float32Array(2000)
  left[3] = 0.25
  right[7] = -0.75
  left[1999] = 0.5
  const peaks = await computePeaks(fakeBuffer([left, right], 1000 * (PEAKS_PER_SEC / 100)))
  expect(peaks).toHaveLength(200)
  expect(peaks[0]).toBe(0.75)
  expect(peaks[1]).toBe(0)
  expect(peaks[199]).toBe(0.5)
})

test('a long file lets other work run in between', async () => {
  let turns = 0
  const timer = setInterval(() => turns++, 0)
  await computePeaks(fakeBuffer([new Float32Array(20_000_000)], 48000))
  clearInterval(timer)
  expect(turns).toBeGreaterThan(2)
})
