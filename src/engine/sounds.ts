import type { Id } from '../model/project'
import type { Kit, Synth } from '../model/notes'
import { drumHit } from './drums'
import { createTone, type Fill } from './synth'

const MAX_BYTES = 64 * 2 ** 20
/** Tones are made this much at a time. */
const PIECE_SEC = 0.25

interface Kept {
  samples: Float32Array
  /** How much of it has been made. */
  made: number
  fill: Fill | null
}

/** Makes sounds when they are first needed, and keeps the ones used most recently. */
export class Sounds {
  /** Least recently used first. */
  private readonly kept = new Map<Id, Kept>()
  private total = 0

  constructor(
    private readonly sampleRate: number,
    private readonly maxBytes = MAX_BYTES,
  ) {}

  get bytes(): number {
    return this.total
  }

  drum(kit: Kit, pitch: number): Float32Array {
    const key = `${kit}-${pitch}`
    return this.use(key, () => {
      const samples = drumHit(kit, pitch, this.sampleRate)
      return { samples, made: samples.length, fill: null }
    }).samples
  }

  /** The start of a held note, at least this many samples long. */
  tone({ preset, brightness }: Synth, pitch: number, frames: number): Float32Array {
    const piece = Math.round(PIECE_SEC * this.sampleRate)
    const kept = this.use(`${preset}-${brightness}-${pitch}`, () => ({
      samples: new Float32Array(piece),
      made: 0,
      fill: createTone(preset, pitch, brightness, this.sampleRate),
    }))
    if (kept.made < frames) {
      const to = Math.ceil(frames / piece) * piece
      if (kept.samples.length < to) {
        const longer = new Float32Array(Math.max(to, kept.samples.length * 2))
        longer.set(kept.samples)
        this.total += longer.byteLength - kept.samples.byteLength
        kept.samples = longer
        this.dropOldest()
      }
      kept.fill!(kept.samples, kept.made, to)
      kept.made = to
    }
    return kept.samples.subarray(0, kept.made)
  }

  private use(key: string, make: () => Kept): Kept {
    let kept = this.kept.get(key)
    if (kept) {
      this.kept.delete(key)
    } else {
      kept = make()
      this.total += kept.samples.byteLength
    }
    this.kept.set(key, kept)
    this.dropOldest()
    return kept
  }

  /** The newest always stays, because it is about to be used. */
  private dropOldest(): void {
    for (const [key, { samples }] of this.kept) {
      if (this.total <= this.maxBytes || this.kept.size === 1) return
      this.kept.delete(key)
      this.total -= samples.byteLength
    }
  }
}
