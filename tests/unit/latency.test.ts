import { expect, test } from 'vitest'
import { findDelaySec } from '../../src/engine/latency'

const RATE = 48_000
const TIMES = Array.from({ length: 8 }, (_, i) => 0.3 + i * 0.5)

/** A repeatable stand-in for room noise. */
function noise(length: number, level: number): Float32Array {
  let seed = 7
  return Float32Array.from({ length }, () => {
    seed = (seed * 16807) % 2147483647
    return (seed / 2147483647 - 0.5) * 2 * level
  })
}

/** What a microphone would hear of clicks played at TIMES. */
function heard(delays: (number | null)[], level = 0.1, noiseLevel = 0.02): Float32Array {
  const samples = noise(RATE * 5, noiseLevel)
  delays.forEach((delay, i) => {
    if (delay === null) return
    const start = Math.round((TIMES[i]! + delay) * RATE)
    for (let n = 0; n < RATE * 0.03; n++) {
      const t = n / RATE
      // Upside down and out of phase, as real microphones may be.
      samples[start + n]! -= level * Math.sin(2 * Math.PI * 1000 * t + 0.7) * Math.pow(0.001 / 0.3, t / 0.03)
    }
  })
  return samples
}
const all = (delay: number) => TIMES.map(() => delay)

test('finds a 73 ms delay in noise', () => {
  expect(Math.abs(findDelaySec(heard(all(0.073)), RATE, TIMES)! - 0.073)).toBeLessThan(0.001)
})

test('finds a long Bluetooth-like delay', () => {
  expect(Math.abs(findDelaySec(heard(all(0.31)), RATE, TIMES)! - 0.31)).toBeLessThan(0.001)
})

test('ignores one stray clap', () => {
  const samples = heard(all(0.073))
  const clap = noise(RATE * 0.02, 0.9)
  samples.set(clap, Math.round((TIMES[3]! + 0.2) * RATE))
  expect(Math.abs(findDelaySec(samples, RATE, TIMES)! - 0.073)).toBeLessThan(0.001)
})

test('silence, or only noise, gives null', () => {
  expect(findDelaySec(new Float32Array(RATE * 5), RATE, TIMES)).toBeNull()
  expect(findDelaySec(noise(RATE * 5, 0.3), RATE, TIMES)).toBeNull()
})

test('clicks that disagree give null', () => {
  expect(findDelaySec(heard([0.05, 0.09, 0.13, 0.17, 0.21, 0.25, 0.29, 0.33]), RATE, TIMES)).toBeNull()
  expect(findDelaySec(heard([0.05, 0.05, 0.05, 0.05, null, null, null, null]), RATE, TIMES)).toBeNull()
})
