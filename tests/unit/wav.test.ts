import { expect, test } from 'vitest'
import { encodeWav, resample } from '../../src/engine/wav'

const tone = (hz: number, rate: number, frames: number) =>
  Float32Array.from({ length: frames }, (_, i) => Math.sin((i * 2 * Math.PI * hz) / rate) * 0.5)

test('conversion keeps tones clean across the range people hear', () => {
  for (const hz of [50, 1000, 10_000, 19_000]) {
    const out = resample(tone(hz, 48_000, 48_000), 48_000, 44_100)
    const wanted = tone(hz, 44_100, 44_100)
    let worst = 0
    // The very ends border on silence, which rings a little.
    for (let i = 200; i < 43_900; i++) worst = Math.max(worst, Math.abs(out[i]! - wanted[i]!))
    expect(20 * Math.log10(worst / 0.5), `${hz} Hz`).toBeLessThan(-70)
  }
})

test('conversion removes what 44.1 kHz cannot hold', () => {
  const out = resample(tone(23_500, 48_000, 48_000), 48_000, 44_100)
  expect(Math.max(...out.slice(200, 43_900).map(Math.abs))).toBeLessThan(0.0005)
})

test('conversion keeps the length and timing', () => {
  const click = new Float32Array(48_000)
  click[24_000] = 1
  const out = resample(click, 48_000, 44_100)
  expect(out).toHaveLength(44_100)
  expect(out.indexOf(Math.max(...out))).toBe(22_050)
  expect(resample(click, 48_000, 48_000)).toBe(click)
  expect(resample(new Float32Array(), 48_000, 44_100)).toHaveLength(0)
})

test('the WAV header is correct, and loud samples clip instead of wrapping', () => {
  const data = encodeWav([Float32Array.of(0, 0.5, 2), Float32Array.of(-0.5, -3, 1)], 44_100)
  const view = new DataView(data)
  const text = (at: number) => String.fromCharCode(...new Uint8Array(data, at, 4))
  expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
  expect(data.byteLength).toBe(44 + 12)
  expect(view.getUint32(4, true)).toBe(data.byteLength - 8)
  expect([16, 20, 22, 24, 28, 32, 34, 40].map((at) => (at === 16 || at === 24 || at === 28 || at === 40 ? view.getUint32(at, true) : view.getUint16(at, true)))).toEqual([
    16, 1, 2, 44_100, 176_400, 4, 16, 12,
  ])
  expect([...new Int16Array(data, 44)]).toEqual([0, -16_384, 16_384, -32_768, 32_767, 32_767])
})
