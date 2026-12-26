const HEADER_BYTES = 44
/** Input samples used on each side of every output sample. */
const REACH = 64
/** Kaiser window shape giving about 80 dB of rejection. */
const WINDOW_BETA = 7.86
/** Middle of the filter's slope, as a share of the highest pitch the output can hold. */
const CUTOFF = 0.957

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

function bessel(x: number): number {
  let sum = 1
  let term = 1
  for (let k = 1; term > sum * 1e-12; k++) {
    term *= (x / (2 * k)) ** 2
    sum += term
  }
  return sum
}

/** Changes the sample rate with a windowed sinc filter, which keeps everything up to about 20 kHz. */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples
  const divisor = gcd(from, to)
  const step = from / divisor
  const phases = to / divisor
  const cutoff = Math.min(1, to / from) * CUTOFF
  const taps = REACH * 2
  // One set of weights for every position an output sample can have between two input samples.
  const weights = new Float32Array(phases * taps)
  for (let phase = 0; phase < phases; phase++) {
    let total = 0
    for (let tap = 0; tap < taps; tap++) {
      const distance = tap - REACH + 1 - phase / phases
      const x = Math.PI * distance * cutoff
      const window = bessel(WINDOW_BETA * Math.sqrt(Math.max(0, 1 - (distance / REACH) ** 2))) / bessel(WINDOW_BETA)
      const weight = (x === 0 ? 1 : Math.sin(x) / x) * window
      weights[phase * taps + tap] = weight
      total += weight
    }
    for (let tap = 0; tap < taps; tap++) weights[phase * taps + tap]! /= total
  }

  const out = new Float32Array(Math.round((samples.length * to) / from))
  for (let i = 0; i < out.length; i++) {
    const position = i * step
    const phase = position % phases
    const first = (position - phase) / phases - REACH + 1
    const start = Math.max(0, -first)
    const end = Math.min(taps, samples.length - first)
    let sum = 0
    for (let tap = start; tap < end; tap++) sum += samples[first + tap]! * weights[phase * taps + tap]!
    out[i] = sum
  }
  return out
}

/** A 16-bit stereo WAV file. Samples beyond full scale are cut off there, as a sound card would. */
export function encodeWav([left, right]: readonly [Float32Array, Float32Array], rate: number): ArrayBuffer {
  const dataBytes = left.length * 4
  const file = new ArrayBuffer(HEADER_BYTES + dataBytes)
  const view = new DataView(file)
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, file.byteLength - 8, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, dataBytes, true)
  const toInt16 = (sample: number) => Math.max(-32_768, Math.min(32_767, Math.round(sample * 32_768)))
  for (let i = 0; i < left.length; i++) {
    view.setInt16(HEADER_BYTES + i * 4, toInt16(left[i]!), true)
    view.setInt16(HEADER_BYTES + i * 4 + 2, toInt16(right[i]!), true)
  }
  return file
}
