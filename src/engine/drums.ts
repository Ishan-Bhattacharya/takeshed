import type { Kit } from '../model/notes'

const MAX_SEC = 2
const ATTACK_SEC = 0.0005
const FADE_OUT_SEC = 0.01
/** A sound is over once it has faded by about 60 dB. */
const FADES_KEPT = 7

/** What a drum is made of. Every part fades on its own. */
interface Recipe {
  /** Sine waves that may fall in pitch from their start. */
  tones?: { hz: number; startHz?: number; dropSec?: number; fadeSec: number; gain: number }[]
  /** Hiss, with everything below lowHz and above highHz turned down. */
  noise?: { lowHz: number; highHz: number; fadeSec: number; gain: number }[]
  /** Restarts the noise at these times, like several hands clapping. */
  bursts?: number[]
  level: number
}

type Hit = 'kick' | 'snare' | 'clap' | 'closedHat' | 'openHat' | 'lowTom' | 'highTom' | 'rim'
/** In the order of DRUM_SOUNDS. */
const HITS: readonly Hit[] = ['kick', 'snare', 'clap', 'closedHat', 'openHat', 'lowTom', 'highTom', 'rim']

const tom = (hz: number, fadeSec: number, hiss: number): Recipe => ({
  tones: [
    { hz, startHz: hz * 1.7, dropSec: 0.05, fadeSec, gain: 1 },
    { hz: hz * 1.52, startHz: hz * 2.2, dropSec: 0.03, fadeSec: fadeSec * 0.4, gain: 0.25 },
  ],
  noise: [{ lowHz: 300, highHz: 3000, fadeSec: 0.02, gain: hiss }],
  level: 0.75,
})

const hat = (fadeSec: number, lowHz: number, rings: number[]): Recipe => ({
  tones: rings.map((hz) => ({ hz, fadeSec: fadeSec * 0.8, gain: 0.12 })),
  noise: [{ lowHz, highHz: 16_000, fadeSec, gain: 1 }],
  level: 0.45,
})

const RECIPES: Record<Kit, Record<Hit, Recipe>> = {
  dry: {
    kick: {
      tones: [{ hz: 52, startHz: 210, dropSec: 0.028, fadeSec: 0.13, gain: 1 }],
      noise: [{ lowHz: 1500, highHz: 6000, fadeSec: 0.004, gain: 0.35 }],
      level: 0.85,
    },
    snare: {
      tones: [
        { hz: 185, startHz: 260, dropSec: 0.015, fadeSec: 0.06, gain: 0.8 },
        { hz: 331, fadeSec: 0.04, gain: 0.35 },
      ],
      noise: [{ lowHz: 1500, highHz: 9000, fadeSec: 0.075, gain: 1.1 }],
      level: 0.75,
    },
    clap: {
      noise: [{ lowHz: 900, highHz: 3200, fadeSec: 0.07, gain: 1 }],
      bursts: [0, 0.011, 0.023],
      level: 0.65,
    },
    closedHat: hat(0.022, 7000, [5320, 7930]),
    openHat: hat(0.16, 6500, [5320, 7930]),
    lowTom: tom(98, 0.18, 0.3),
    highTom: tom(165, 0.14, 0.3),
    rim: {
      tones: [
        { hz: 1720, fadeSec: 0.012, gain: 1 },
        { hz: 498, fadeSec: 0.02, gain: 0.6 },
      ],
      noise: [{ lowHz: 2000, highHz: 8000, fadeSec: 0.005, gain: 0.4 }],
      level: 0.6,
    },
  },
  deep: {
    kick: {
      tones: [{ hz: 41, startHz: 150, dropSec: 0.05, fadeSec: 0.27, gain: 1 }],
      noise: [{ lowHz: 600, highHz: 2500, fadeSec: 0.004, gain: 0.2 }],
      level: 0.88,
    },
    snare: {
      tones: [
        { hz: 142, startHz: 200, dropSec: 0.03, fadeSec: 0.11, gain: 1 },
        { hz: 238, fadeSec: 0.07, gain: 0.3 },
      ],
      noise: [{ lowHz: 800, highHz: 5500, fadeSec: 0.14, gain: 1 }],
      level: 0.78,
    },
    clap: {
      noise: [{ lowHz: 600, highHz: 2000, fadeSec: 0.14, gain: 1 }],
      bursts: [0, 0.014, 0.027, 0.043],
      level: 0.68,
    },
    closedHat: hat(0.035, 5000, [3910, 6130]),
    openHat: hat(0.27, 4800, [3910, 6130]),
    lowTom: tom(68, 0.27, 0.15),
    highTom: tom(112, 0.23, 0.15),
    rim: {
      tones: [
        { hz: 1130, fadeSec: 0.02, gain: 1 },
        { hz: 372, fadeSec: 0.04, gain: 0.8 },
      ],
      level: 0.6,
    },
  },
  crisp: {
    kick: {
      tones: [{ hz: 60, startHz: 420, dropSec: 0.016, fadeSec: 0.1, gain: 1 }],
      noise: [{ lowHz: 3000, highHz: 12_000, fadeSec: 0.006, gain: 0.6 }],
      level: 0.85,
    },
    snare: {
      tones: [
        { hz: 218, startHz: 390, dropSec: 0.01, fadeSec: 0.045, gain: 0.7 },
        { hz: 415, fadeSec: 0.03, gain: 0.4 },
      ],
      noise: [{ lowHz: 3000, highHz: 14_000, fadeSec: 0.1, gain: 1.3 }],
      level: 0.75,
    },
    clap: {
      noise: [{ lowHz: 1600, highHz: 6500, fadeSec: 0.09, gain: 1 }],
      bursts: [0, 0.009, 0.018],
      level: 0.62,
    },
    closedHat: hat(0.014, 9000, [8210, 10_730]),
    openHat: hat(0.11, 8500, [8210, 10_730]),
    lowTom: tom(124, 0.13, 0.5),
    highTom: tom(208, 0.1, 0.5),
    rim: {
      tones: [
        { hz: 2480, fadeSec: 0.008, gain: 1 },
        { hz: 805, fadeSec: 0.012, gain: 0.5 },
      ],
      noise: [{ lowHz: 4000, highHz: 14_000, fadeSec: 0.004, gain: 0.6 }],
      level: 0.55,
    },
  },
}

/** Numbers from -1 to 1 that look random, but are the same every time. */
function hiss(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 31 - 1
  }
}

/** How long the whole sound lasts. */
export function drumSec(kit: Kit, pitch: number): number {
  const { tones = [], noise = [], bursts = [0] } = RECIPES[kit][HITS[pitch]!]
  const fades = [...tones, ...noise].map((part) => part.fadeSec * FADES_KEPT)
  return Math.min(MAX_SEC, bursts.at(-1)! + Math.max(...fades))
}

/** The whole sound, in mono. */
export function drumHit(kit: Kit, pitch: number, sampleRate: number): Float32Array {
  const { tones = [], noise = [], bursts = [0], level } = RECIPES[kit][HITS[pitch]!]
  const lastBurst = bursts.at(-1)!
  const out = new Float32Array(Math.round(drumSec(kit, pitch) * sampleRate))

  for (const { hz, startHz = hz, dropSec = 1, fadeSec, gain } of tones) {
    let phase = 0
    for (let i = 0; i < out.length; i++) {
      const sec = i / sampleRate
      out[i]! += Math.sin(phase) * gain * Math.exp(-sec / fadeSec)
      phase += (2 * Math.PI * (hz + (startHz - hz) * Math.exp(-sec / dropSec))) / sampleRate
    }
  }
  noise.forEach(({ lowHz, highHz, fadeSec, gain }, part) => {
    const next = hiss(KIT_SEEDS[kit] + pitch * 16 + part)
    const share = (cornerHz: number) => 1 - Math.exp((-2 * Math.PI * cornerHz) / sampleRate)
    const [below, above] = [share(lowHz), share(highHz)]
    // Each filter runs twice, for a steeper edge.
    const kept = [0, 0, 0, 0]
    for (let i = 0; i < out.length; i++) {
      let x = next()
      x -= kept[0]! += below * (x - kept[0]!)
      x -= kept[1]! += below * (x - kept[1]!)
      x = kept[2]! += above * (x - kept[2]!)
      x = kept[3]! += above * (x - kept[3]!)
      const sec = i / sampleRate
      const burst = bursts.findLast((at) => at <= sec)!
      // Every burst but the last is cut short.
      out[i]! += x * gain * Math.exp(-(sec - burst) / (burst === lastBurst ? fadeSec : 0.006))
    }
  })

  const attack = ATTACK_SEC * sampleRate
  const fadeOut = FADE_OUT_SEC * sampleRate
  let peak = 0
  for (let i = 0; i < out.length; i++) {
    out[i]! *= Math.min(1, i / attack, (out.length - 1 - i) / fadeOut)
    peak = Math.max(peak, Math.abs(out[i]!))
  }
  return out.map((value) => (value / peak) * level)
}

const KIT_SEEDS: Record<Kit, number> = { dry: 1000, deep: 2000, crisp: 3000 }
