import type { Kit, Synth } from '../model/notes'
import { drumHit } from './drums'
import { createTone, type Tone } from './synth'

const MAX_BYTES = 64 * 2 ** 20
/** Held notes are made and kept in pieces of this many samples, a multiple of 16. */
const PIECE_FRAMES = 8192

interface HeldTone extends Tone {
  /** The state at the start of each piece reached so far. A piece that was dropped is made again from there. */
  states: Float64Array[]
  /** How many of its pieces are kept. */
  pieces: number
}

interface Kept {
  samples: Float32Array
  /** What it is a piece of. Drums are kept whole. */
  toneKey: string | null
}

/** Makes sounds when they are first needed, and keeps the ones used most recently. */
export class Sounds {
  /** Least recently used first. */
  private readonly kept = new Map<string, Kept>()
  /** Those with a piece kept. */
  private readonly tones = new Map<string, HeldTone>()
  private total = 0

  constructor(
    readonly sampleRate: number,
    private readonly maxBytes = MAX_BYTES,
  ) {}

  get bytes(): number {
    return this.total
  }

  drum(kit: Kit, pitch: number): Float32Array {
    return this.use(`${kit}-${pitch}`, null, () => drumHit(kit, pitch, this.sampleRate))
  }

  /** Part of a held note, counted in samples from its start. */
  tone({ preset, brightness }: Synth, pitch: number, from: number, to: number): Float32Array {
    const out = new Float32Array(to - from)
    const toneKey = `${preset}-${brightness}-${pitch}`
    for (let i = Math.floor(from / PIECE_FRAMES); i * PIECE_FRAMES < to; i++) {
      const samples = this.use(`${toneKey}-${i}`, toneKey, () => {
        const tone = this.tones.get(toneKey) ?? this.begin(createTone(preset, pitch, brightness, this.sampleRate))
        this.tones.set(toneKey, tone)
        tone.pieces++
        return makePiece(tone, i)
      })
      const start = i * PIECE_FRAMES
      const first = Math.max(from, start)
      out.set(samples.subarray(first - start, to - start), first - from)
    }
    return out
  }

  private begin(tone: Tone): HeldTone {
    return { ...tone, states: [tone.start], pieces: 0 }
  }

  private use(key: string, toneKey: string | null, make: () => Float32Array): Float32Array {
    let kept = this.kept.get(key)
    if (kept) {
      this.kept.delete(key)
    } else {
      kept = { samples: make(), toneKey }
      this.total += kept.samples.byteLength
    }
    this.kept.set(key, kept)
    this.dropOldest()
    return kept.samples
  }

  /** The newest always stays, because it is about to be used. */
  private dropOldest(): void {
    for (const [key, { samples, toneKey }] of this.kept) {
      if (this.total <= this.maxBytes || this.kept.size === 1) return
      this.kept.delete(key)
      this.total -= samples.byteLength
      const tone = toneKey === null ? undefined : this.tones.get(toneKey)
      if (tone && --tone.pieces === 0) this.tones.delete(toneKey!)
    }
  }
}

function makePiece({ states, fill }: HeldTone, index: number): Float32Array {
  const samples = new Float32Array(PIECE_FRAMES)
  // Usually one turn. More when playback starts in the middle of a note.
  for (let i = Math.min(index, states.length - 1); i <= index; i++) {
    const state = states[i]!.slice()
    fill(state, samples, i * PIECE_FRAMES)
    states[i + 1] ??= state
  }
  return samples
}
