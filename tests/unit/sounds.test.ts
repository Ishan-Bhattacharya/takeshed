import { expect, test, vi } from 'vitest'
import { drumHit } from '../../src/engine/drums'
import { Sounds } from '../../src/engine/sounds'
import { synthTone } from '../../src/engine/synth'
import { DRUM_SOUNDS, KITS, LOWEST, HIGHEST, PRESETS, type Synth } from '../../src/model/notes'

const RATE = 48_000
const peak = (x: Float32Array) => x.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
const hzOf = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12)

/** Magnitudes of a power-of-two stretch of sound, seen through a smooth window. */
function spectrum(x: Float32Array): Float64Array {
  const n = x.length
  const re = Float64Array.from(x, (value, i) => value * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)))
  const im = new Float64Array(n)
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) [re[i], re[j]] = [re[j]!, re[i]!]
  }
  for (let size = 2; size <= n; size *= 2) {
    for (let k = 0; k < size / 2; k++) {
      const [c, s] = [Math.cos((2 * Math.PI * k) / size), -Math.sin((2 * Math.PI * k) / size)]
      for (let a = k; a < n; a += size) {
        const b = a + size / 2
        const [r, i] = [re[b]! * c - im[b]! * s, re[b]! * s + im[b]! * c]
        re[b] = re[a]! - r
        im[b] = im[a]! - i
        re[a]! += r
        im[a]! += i
      }
    }
  }
  return re.subarray(0, n / 2).map((value, i) => Math.hypot(value, im[i]!))
}

const each = <T, U>(as: readonly T[], bs: readonly U[]) => as.flatMap((a) => bs.map((b) => [a, b] as const))

test.each(each(KITS, DRUM_SOUNDS))('%s $name starts and ends in silence, at a sensible level', (kit, { pitch }) => {
  const hit = drumHit(kit, pitch, RATE)
  expect(hit.length).toBeLessThanOrEqual(2 * RATE)
  expect(Math.abs(hit[0]!)).toBeLessThan(0.01)
  expect(Math.abs(hit.at(-1)!)).toBeLessThan(0.001)
  expect(peak(hit)).toBeGreaterThan(0.3)
  expect(peak(hit)).toBeLessThan(0.9)
})

test('no two drum sounds are the same', () => {
  const hits = each(KITS, DRUM_SOUNDS).map(([kit, { pitch }]) => drumHit(kit, pitch, RATE).slice(0, 2000).join())
  expect(new Set(hits).size).toBe(24)
})

test.each(each(PRESETS, [24, 45, 69, 96]))('%s is in tune at pitch %i', (preset, pitch) => {
  // Detuned layers take up to 13 s to drift apart and back, so low notes are heard for longer, at a lower rate.
  const shrink = pitch < 60 ? 32 : 1
  const n = 2 ** 15 * (shrink === 1 ? 4 : 1)
  const rate = RATE / shrink
  const tone = synthTone(preset, pitch, 0.5, n / rate, RATE)
  const magnitudes = spectrum(
    Float32Array.from({ length: n }, (_, i) => {
      let sum = 0
      for (let k = 0; k < shrink; k++) sum += tone[i * shrink + k]!
      return sum / shrink
    }),
  )
  const hz = hzOf(pitch)
  // Slightly detuned layers centre on the note, so this takes the middle of what is around it.
  let sum = 0
  let weight = 0
  for (let bin = Math.ceil((hz * 0.96 * n) / rate); (bin * rate) / n < hz * 1.04; bin++) {
    sum += bin * magnitudes[bin]! ** 2
    weight += magnitudes[bin]! ** 2
  }
  const cents = 1200 * Math.log2(((sum / weight) * rate) / n / hz)
  expect(Math.abs(cents)).toBeLessThan(3)
})

test.each(each(PRESETS, [0, 0.5, 1]))('%s at brightness %d starts silent and has a sensible level at every pitch', (preset, brightness) => {
  for (let pitch = LOWEST; pitch <= HIGHEST; pitch += 6) {
    const tone = synthTone(preset, pitch, brightness, 1.5, RATE)
    expect(Math.abs(tone[0]!)).toBeLessThan(0.01)
    expect(peak(tone), `pitch ${pitch}`).toBeGreaterThan(0.3)
    expect(peak(tone), `pitch ${pitch}`).toBeLessThan(0.9)
  }
})

test.each(PRESETS)('a longer %s starts with the shorter one', (preset) => {
  const long = synthTone(preset, 60, 0.7, 2, RATE)
  expect(long.length).toBe(2 * RATE)
  expect(long.slice(0, RATE / 3)).toEqual(synthTone(preset, 60, 0.7, 1 / 3, RATE))
})

test.each(PRESETS)('brightness adds high sound to %s', (preset) => {
  const highs = (brightness: number) => {
    const magnitudes = spectrum(synthTone(preset, 57, brightness, 2 ** 15 / RATE, RATE))
    const power = (from: number) => magnitudes.slice(from).reduce((sum, value) => sum + value ** 2, 0)
    return power(Math.round((1000 * 2 ** 15) / RATE)) / power(1)
  }
  expect(highs(0.5)).toBeGreaterThan(highs(0) * 1.5)
  expect(highs(1)).toBeGreaterThan(highs(0.5) * 1.5)
})

test.each(PRESETS)('a high %s stays free of false tones', (preset) => {
  const n = 2 ** 16
  const magnitudes = spectrum(synthTone(preset, HIGHEST, 1, n / RATE + 0.1, RATE).slice(-n))
  const half = hzOf(HIGHEST) / 2
  let real = 0
  let stray = 0
  for (let bin = 1; (bin * RATE) / n < 10_000; bin++) {
    const hz = (bin * RATE) / n
    const isReal = Math.abs(hz - Math.round(hz / half) * half) < 60 && hz > 60
    if (isReal) real = Math.max(real, magnitudes[bin]!)
    else stray = Math.max(stray, magnitudes[bin]!)
  }
  expect(20 * Math.log10(stray / real)).toBeLessThan(-60)
})

const synth: Synth = { type: 'synth', preset: 'pad', brightness: 0.5, releaseSec: 1 }

test('the same request gives the same samples', () => {
  expect(new Sounds(RATE).drum('deep', 1)).toEqual(new Sounds(RATE).drum('deep', 1))
  const sounds = new Sounds(RATE)
  const early = sounds.tone(synth, 60, 0, 1000)
  expect(sounds.tone(synth, 60, 0, 90_000)).toEqual(synthTone('pad', 60, 0.5, 90_000 / RATE, RATE))
  expect(sounds.tone(synth, 60, 0, 1000)).toEqual(early)
})

test('a kept sound is not computed again', () => {
  const sounds = new Sounds(RATE)
  expect(sounds.drum('dry', 0)).toBe(sounds.drum('dry', 0))
  sounds.tone(synth, 60, 0, 1000)
  const filter = vi.spyOn(Math, 'tan')
  sounds.tone({ ...synth, releaseSec: 2 }, 60, 0, 1000)
  expect(filter).not.toHaveBeenCalled()
  filter.mockRestore()
})

test.each(PRESETS)('any part of a %s is the same, whether or not its pieces were dropped', (preset) => {
  const whole = synthTone(preset, 60, 0.5, 3, RATE)
  // Room for two pieces.
  const sounds = new Sounds(RATE, 70_000)
  for (const [from, to] of [[100_000, 100_100], [0, 50_000], [8191, 8193], [120_000, 144_000], [16_384, 24_576]] as const) {
    expect(sounds.tone({ ...synth, preset }, 60, from, to)).toEqual(whole.slice(from, to))
    expect(sounds.bytes).toBeLessThanOrEqual(70_000)
  }
})

test('kept sounds stay within the memory limit, and the oldest go first', () => {
  const sounds = new Sounds(RATE, 2_000_000)
  const filter = vi.spyOn(Math, 'tan')
  const isMade = (pitch: number) => {
    filter.mockClear()
    sounds.tone(synth, pitch, 0, RATE)
    return filter.mock.calls.length > 0
  }
  isMade(24)
  isMade(25)
  for (let pitch = 26; pitch < 60; pitch++) {
    expect(isMade(pitch)).toBe(true)
    // Used all the time, so it stays.
    expect(isMade(25)).toBe(false)
    expect(sounds.bytes).toBeLessThanOrEqual(2_000_000)
  }
  expect(isMade(24)).toBe(true)
  filter.mockRestore()
})

test('a one-second note takes under 10 ms to compute', () => {
  for (const preset of PRESETS) {
    const times = Array.from({ length: 30 }, (_, i) => {
      const from = performance.now()
      synthTone(preset, 40 + i, 0.5, 1, RATE)
      return performance.now() - from
    })
    expect(times.slice(10).sort((a, b) => a - b)[10], preset).toBeLessThan(10)
  }
})
