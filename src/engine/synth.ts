import type { Preset } from '../model/notes'

type Shape = 'saw' | 'square'

interface Envelope {
  attackSec: number
  /** Level while held, after the decay. */
  sustain: number
  decaySec: number
}

/** Layered oscillators through a low-pass filter that closes after the start of the note. */
interface Filtered extends Envelope {
  layers: { shape: Shape; octave: number; cents: number; gain: number }[]
  /** The filter's resting frequency for the A below middle C. */
  cutoffHz: number
  /** How far the filter follows the pitch, from 0 to 1. */
  tracking: number
  /** How many times higher the filter starts. */
  sweep: number
  sweepSec: number
  /** From 0 to 1. */
  resonance: number
  level: number
}

/** Sine waves at multiples of the pitch, each fading on its own. */
interface Additive extends Envelope {
  partials: { ratio: number; gain: number; fadeSec: number }[]
  level: number
}

const VOICES: Record<Preset, Filtered | Additive> = {
  bass: {
    layers: [
      { shape: 'saw', octave: 0, cents: 0, gain: 0.8 },
      { shape: 'square', octave: -1, cents: 0, gain: 0.55 },
    ],
    attackSec: 0.004,
    sustain: 0.7,
    decaySec: 0.25,
    cutoffHz: 420,
    tracking: 0.6,
    sweep: 5,
    sweepSec: 0.09,
    resonance: 0.35,
    level: 0.4,
  },
  pluck: {
    layers: [
      { shape: 'saw', octave: 0, cents: -4, gain: 0.6 },
      { shape: 'saw', octave: 0, cents: 4, gain: 0.6 },
    ],
    attackSec: 0.002,
    sustain: 0,
    decaySec: 0.35,
    cutoffHz: 500,
    tracking: 0.7,
    sweep: 11,
    sweepSec: 0.07,
    resonance: 0.25,
    level: 0.6,
  },
  keys: {
    partials: [
      { ratio: 1, gain: 1, fadeSec: 1.6 },
      { ratio: 2, gain: 0.42, fadeSec: 0.9 },
      { ratio: 3, gain: 0.16, fadeSec: 0.6 },
      { ratio: 4, gain: 0.14, fadeSec: 0.4 },
      { ratio: 5, gain: 0.05, fadeSec: 0.3 },
      { ratio: 7, gain: 0.08, fadeSec: 0.12 },
      { ratio: 11, gain: 0.05, fadeSec: 0.05 },
    ],
    attackSec: 0.003,
    sustain: 1,
    decaySec: 1,
    level: 0.45,
  },
  lead: {
    layers: [
      { shape: 'saw', octave: 0, cents: -4, gain: 0.5 },
      { shape: 'saw', octave: 0, cents: 4, gain: 0.5 },
      { shape: 'square', octave: 0, cents: 0, gain: 0.35 },
    ],
    attackSec: 0.008,
    sustain: 0.8,
    decaySec: 0.3,
    cutoffHz: 1200,
    tracking: 0.8,
    sweep: 1.5,
    sweepSec: 0.2,
    resonance: 0.3,
    level: 0.4,
  },
  pad: {
    layers: [
      { shape: 'saw', octave: 0, cents: -9, gain: 0.45 },
      { shape: 'saw', octave: 0, cents: 0, gain: 0.45 },
      { shape: 'saw', octave: 0, cents: 9, gain: 0.45 },
    ],
    attackSec: 0.35,
    sustain: 0.85,
    decaySec: 1.5,
    cutoffHz: 900,
    tracking: 0.7,
    sweep: 0.6,
    sweepSec: 1.2,
    resonance: 0.1,
    level: 0.6,
  },
  organ: {
    partials: [
      { ratio: 0.5, gain: 0.45, fadeSec: Infinity },
      { ratio: 1, gain: 0.8, fadeSec: Infinity },
      { ratio: 2, gain: 0.5, fadeSec: Infinity },
      { ratio: 3, gain: 0.35, fadeSec: Infinity },
      { ratio: 4, gain: 0.22, fadeSec: Infinity },
      { ratio: 6, gain: 0.12, fadeSec: Infinity },
      { ratio: 8, gain: 0.12, fadeSec: Infinity },
    ],
    attackSec: 0.006,
    sustain: 1,
    decaySec: 1,
    level: 0.33,
  },
}

/** The filter's frequency is worked out once in this many samples. */
const CONTROL_FRAMES = 16
const HIGHEST_PARTIAL = 0.45
const HIGHEST_CUTOFF = 0.42

const pitchToHz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12)

/**
 * What to take off a wave that falls by 2 at phase 0, so that the fall is spread over four samples.
 * A sudden fall would add false tones. The shape is a cubic B-spline, summed.
 */
function smoothing(phase: number, step: number): number {
  const after = phase / step
  if (after < 2) return -spread(-after)
  const before = (phase - 1) / step
  return before > -2 ? spread(before) : 0
}

/** From 0 at two samples before the fall to 1 at the fall. */
const spread = (t: number) => (t < -1 ? (t + 2) ** 4 / 12 : 1 + (4 * t) / 3 - (2 * t ** 3) / 3 - t ** 4 / 4)

/** One held note, made piece by piece. It has no end of its own. */
export interface Tone {
  /** Everything needed to go on from the very start. */
  readonly start: Float64Array
  /**
   * Fills out with the samples from this one on, and moves the state to the end of them.
   * The first must be a multiple of 16.
   */
  fill(state: Float64Array, out: Float32Array, from: number): void
}

function envelope({ attackSec, sustain, decaySec }: Envelope, rate: number, state: Float64Array): (frame: number) => number {
  const attack = attackSec * rate
  const step = Math.exp(-1 / (decaySec * rate))
  let fading = state[0]!
  return (frame) => {
    if (frame < attack) return frame / attack
    state[0] = fading *= step
    return sustain + fading
  }
}

function filtered(voice: Filtered, hz: number, brightness: number, rate: number): Tone {
  const voices = voice.layers.map(({ shape, octave, cents, gain }) => ({
    isSaw: shape === 'saw',
    step: (hz * 2 ** (octave + cents / 1200)) / rate,
    gain,
  }))
  const resting = voice.cutoffHz * (hz / 220) ** voice.tracking * 2 ** ((brightness - 0.5) * 4)
  const damping = 2 - 1.7 * voice.resonance
  // The envelope, the filter's two, and where each layer is in its wave.
  // Those are apart, so that the layers don't start as one loud wave.
  const start = Float64Array.of(1 - voice.sustain, 0, 0, ...voices.map((_, i) => (0.25 + i * 0.37) % 1))
  const fill: Tone['fill'] = (state, out, from) => {
    const amplitude = envelope(voice, rate, state)
    const layers = voices.map((layer, i) => ({ ...layer, phase: state[3 + i]! }))
    let band = state[1]!
    let low = state[2]!
    let a1 = 0
    let a2 = 0
    let a3 = 0
    for (let n = 0; n < out.length; n++) {
      const i = from + n
      if (i % CONTROL_FRAMES === 0) {
        const cutoff = resting * (1 + voice.sweep * Math.exp(-i / (voice.sweepSec * rate)))
        // Never below the note itself, which would leave high notes nearly silent.
        const g = Math.tan(Math.PI * Math.min(HIGHEST_CUTOFF, Math.max(hz * 1.2, cutoff) / rate))
        a1 = 1 / (1 + g * (g + damping))
        a2 = g * a1
        a3 = g * a2
      }
      let input = 0
      for (const layer of layers) {
        const { phase, step } = layer
        if (layer.isSaw) {
          input += layer.gain * (2 * phase - 1 - smoothing(phase, step))
        } else {
          const other = phase < 0.5 ? phase + 0.5 : phase - 0.5
          input += layer.gain * ((phase < 0.5 ? 1 : -1) + smoothing(phase, step) - smoothing(other, step))
        }
        layer.phase = phase + step < 1 ? phase + step : phase + step - 1
      }
      const v3 = input - low
      const v1 = a1 * band + a2 * v3
      const v2 = low + a2 * band + a3 * v3
      band = 2 * v1 - band
      low = 2 * v2 - low
      out[n] = v2 * voice.level * amplitude(i)
    }
    state.set([band, low, ...layers.map(({ phase }) => phase)], 1)
  }
  return { start, fill }
}

function additive(voice: Additive, hz: number, brightness: number, rate: number): Tone {
  const partials = voice.partials.map((partial) => ({
    ...partial,
    gain: partial.gain * Math.max(1, partial.ratio) ** ((brightness - 0.5) * 2),
  }))
  // Brighter should not also be louder.
  const total = (list: { gain: number }[]) => list.reduce((sum, { gain }) => sum + gain, 0)
  const level = (voice.level * total(voice.partials)) / total(partials)
  const turns = partials
    .filter(({ ratio }) => (ratio * hz) / rate < HIGHEST_PARTIAL)
    .map(({ ratio, gain, fadeSec }) => {
      const turn = (2 * Math.PI * ratio * hz) / rate
      const fade = Math.exp(-1 / (fadeSec * rate))
      return { cos: Math.cos(turn) * fade, sin: Math.sin(turn) * fade, gain }
    })
  // The envelope, then where each wave is.
  const start = Float64Array.of(1 - voice.sustain, ...turns.flatMap(({ gain }) => [gain, 0]))
  const fill: Tone['fill'] = (state, out, from) => {
    const amplitude = envelope(voice, rate, state)
    const waves = turns.map(({ cos, sin }, i) => ({ cos, sin, x: state[1 + 2 * i]!, y: state[2 + 2 * i]! }))
    for (let n = 0; n < out.length; n++) {
      let sum = 0
      for (const wave of waves) {
        sum += wave.y
        const x = wave.x * wave.cos - wave.y * wave.sin
        wave.y = wave.x * wave.sin + wave.y * wave.cos
        wave.x = x
      }
      out[n] = sum * level * amplitude(from + n)
    }
    state.set(waves.flatMap(({ x, y }) => [x, y]), 1)
  }
  return { start, fill }
}

export function createTone(preset: Preset, pitch: number, brightness: number, sampleRate: number): Tone {
  const voice = VOICES[preset]
  const make = 'layers' in voice ? filtered : additive
  return make(voice as Filtered & Additive, pitchToHz(pitch), brightness, sampleRate)
}

export function synthTone(preset: Preset, pitch: number, brightness: number, sec: number, sampleRate: number): Float32Array {
  const out = new Float32Array(Math.round(sec * sampleRate))
  const { start, fill } = createTone(preset, pitch, brightness, sampleRate)
  fill(start, out, 0)
  return out
}
