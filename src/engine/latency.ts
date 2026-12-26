import { CLICK_SEC, CLICK_FREQUENCY, CLICK_DECAY_PER_SEC } from './schedule'

const MAX_DELAY_SEC = 0.45
const AGREE_WITHIN_SEC = 0.005
const MIN_AGREEING = 6
/** How much a sound must resemble the click, from 0 to 1. */
const MIN_LIKENESS = 0.3
const COARSE_STEP = 12

/**
 * How late the clicks played at the given times appear in a recording, or null if that is unclear.
 * Compares every position with the click's own shape, ignoring its loudness and phase.
 */
export function findDelaySec(samples: Float32Array, sampleRate: number, clickTimesSec: number[]): number | null {
  const length = Math.round(CLICK_SEC * sampleRate)
  const sin = new Float32Array(length)
  const cos = new Float32Array(length)
  let shapeEnergy = 0
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate
    const level = Math.exp(-CLICK_DECAY_PER_SEC * t)
    sin[i] = level * Math.sin(2 * Math.PI * CLICK_FREQUENCY * t)
    cos[i] = level * Math.cos(2 * Math.PI * CLICK_FREQUENCY * t)
    shapeEnergy += (level * level) / 2
  }

  const match = (at: number) => {
    let s = 0
    let c = 0
    let energy = 0
    for (let i = 0; i < length; i++) {
      const x = samples[at + i] ?? 0
      s += x * sin[i]!
      c += x * cos[i]!
      energy += x * x
    }
    const strength = Math.hypot(s, c)
    return { strength, likeness: energy > 0 ? strength / Math.sqrt(energy * shapeEnergy) : 0 }
  }

  const delays = clickTimesSec.flatMap((time) => {
    const start = Math.round(time * sampleRate)
    let best = { at: start, strength: 0, likeness: 0 }
    const consider = (at: number) => {
      const found = match(at)
      if (found.likeness >= MIN_LIKENESS && found.strength > best.strength) best = { at, ...found }
    }
    for (let at = start; at < start + MAX_DELAY_SEC * sampleRate; at += COARSE_STEP) consider(at)
    if (best.strength === 0) return []
    const near = best.at
    for (let at = Math.max(start, near - COARSE_STEP); at < near + COARSE_STEP; at++) consider(at)
    return [best.at / sampleRate - time]
  })

  const middle = median(delays)
  if (middle === null) return null
  const agreeing = delays.filter((delay) => Math.abs(delay - middle) <= AGREE_WITHIN_SEC)
  return agreeing.length >= MIN_AGREEING ? median(agreeing) : null
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2
}
