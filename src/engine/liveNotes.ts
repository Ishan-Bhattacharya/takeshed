import { NORMAL } from '../model/notes'
import type { Id, Track } from '../model/project'
import { CLOSED_HAT, CUT_SEC, OPEN_HAT, velocityGain } from './planNotes'
import { timeAfter } from './quirks'
import type { Sounds } from './sounds'

const LONGEST_SEC = 30
const PIECE_SEC = 0.5
const TIMER_MS = 100
const LEAD_SEC = 0.01
/**
 * Pieces are blended into each other for this long. Firefox often starts the first one a little late, and it would
 * otherwise be heard as a click where the next one begins.
 */
const BLEND_SEC = 0.01

interface Voice {
  track: Track
  pitch: number
  gain: GainNode
  startAt: number
  /** How much of the tone has been sent to the browser. */
  queuedFrames: number
}

/** Notes played by hand, whether or not the song is playing. */
export class LiveNotes {
  /** By track and pitch. Null while the audio is still starting. */
  private readonly held = new Map<string, Voice | null>()
  private openHat: GainNode | null = null
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(
    private readonly ctx: AudioContext,
    private readonly outFor: (trackId: Id) => AudioNode,
    private readonly sounds: Sounds,
    /** The browser refused to start the audio. */
    private readonly onRefused: () => void = () => {},
  ) {}

  on(track: Track, pitch: number): void {
    if (track.instrument?.type === 'drums') {
      // Drums ring out on their own, so there is nothing to hold.
      if (this.ctx.state === 'running') this.hit(track, pitch)
      else this.ctx.resume().then(() => this.hit(track, pitch), this.onRefused)
      return
    }
    const key = keyOf(track.id, pitch)
    if (this.held.has(key)) return
    this.held.set(key, null)
    if (this.ctx.state === 'running') return this.begin(key, track, pitch)
    this.ctx.resume().then(
      () => {
        // It may have been let go while the audio was starting.
        if (this.held.get(key) === null) this.begin(key, track, pitch)
      },
      () => {
        this.held.delete(key)
        this.onRefused()
      },
    )
  }

  off(trackId: Id, pitch: number): void {
    const key = keyOf(trackId, pitch)
    const voice = this.held.get(key)
    this.held.delete(key)
    if (this.held.size === 0) clearInterval(this.timer)
    if (voice?.track.instrument?.type !== 'synth') return
    const { releaseSec } = voice.track.instrument
    this.queue(voice, releaseSec)
    fadeOut(voice.gain, this.ctx.currentTime, releaseSec)
  }

  private createVoice(track: Track, pitch: number): Voice {
    const gain = this.ctx.createGain()
    gain.gain.value = velocityGain(NORMAL)
    gain.connect(this.outFor(track.id))
    return { track, pitch, gain, startAt: this.ctx.currentTime, queuedFrames: 0 }
  }

  private hit(track: Track, pitch: number): void {
    if (track.instrument?.type !== 'drums') return
    const voice = this.createVoice(track, pitch)
    if (pitch === CLOSED_HAT || pitch === OPEN_HAT) {
      if (this.openHat) fadeOut(this.openHat, this.ctx.currentTime, CUT_SEC)
      this.openHat = pitch === OPEN_HAT ? voice.gain : null
    }
    this.play(voice.gain, this.sounds.drum(track.instrument.kit, pitch), voice.startAt)
  }

  private begin(key: string, track: Track, pitch: number): void {
    const { ctx } = this
    const voice = this.createVoice(track, pitch)
    this.held.set(key, voice)
    // Kept for the call below. Making it takes time, and the start is chosen after that.
    const now = timeAfter(ctx, () => {
      if (track.instrument?.type !== 'synth') return
      this.sounds.tone(track.instrument, pitch, 0, Math.ceil((PIECE_SEC + BLEND_SEC) * ctx.sampleRate))
    })
    voice.startAt = now + LEAD_SEC
    this.queue(voice, PIECE_SEC)
    clearInterval(this.timer)
    this.timer = setInterval(() => {
      for (const held of this.held.values()) {
        if (held?.track.instrument?.type !== 'synth') continue
        if (ctx.currentTime - held.startAt > LONGEST_SEC) this.off(held.track.id, held.pitch)
        else this.queue(held, PIECE_SEC)
      }
    }, TIMER_MS)
  }

  /** Makes sure the tone goes on for at least this long from now. */
  private queue(voice: Voice, aheadSec: number): void {
    const { instrument } = voice.track
    if (instrument?.type !== 'synth') return
    const { sampleRate, currentTime } = this.ctx
    const until = Math.ceil((currentTime - voice.startAt + aheadSec) * sampleRate)
    if (until <= voice.queuedFrames) return
    const to = Math.max(until, voice.queuedFrames + Math.round((PIECE_SEC / 2) * sampleRate))
    const blendFrames = Math.round(BLEND_SEC * sampleRate)
    const from = voice.startAt + voice.queuedFrames / sampleRate
    const end = voice.startAt + to / sampleRate
    const blend = this.ctx.createGain()
    if (voice.queuedFrames > 0) {
      blend.gain.setValueAtTime(0, from)
      blend.gain.linearRampToValueAtTime(1, from + BLEND_SEC)
    }
    blend.gain.setValueAtTime(1, end)
    blend.gain.linearRampToValueAtTime(0, end + BLEND_SEC)
    blend.connect(voice.gain)
    this.play(blend, this.sounds.tone(instrument, voice.pitch, voice.queuedFrames, to + blendFrames), from)
    voice.queuedFrames = to
  }

  private play(to: AudioNode, samples: Float32Array, at: number): void {
    const { ctx } = this
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate)
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(to)
    source.start(at)
  }
}

const keyOf = (trackId: Id, pitch: number) => JSON.stringify({ trackId, pitch })

/** Fades as a note in a clip does. */
function fadeOut({ gain }: GainNode, at: number, sec: number): void {
  const from = gain.value
  gain.setValueCurveAtTime(
    Array.from({ length: 33 }, (_, i) => from * (1 - i / 32) ** 2),
    at,
    sec,
  )
}
