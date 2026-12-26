import type { Id } from '../model/project'
import type { PlannedClip } from './plan'

/** One array per channel, at the context's rate. Shorter than asked if the audio ends first. */
export type ReadAudio = (assetId: Id, fromFrame: number, frames: number) => Promise<Float32Array[]>

const BLOCK_SEC = 2
const PREPARE_SEC = 2
const QUEUE_SEC = 6
/** How far ahead of "now" a late block is started. */
const CATCH_UP_SEC = 0.01
const FADE_SEC = 0.002

interface Voice {
  trackId: Id
  assetId: Id
  /** Frames after the start of playback. */
  startFrame: number
  offsetFrame: number
  frames: number
  fadeIn: boolean
  fadeOut: boolean
  /** How much of this clip has been requested. */
  requested: number
}

interface Block {
  trackId: Id
  startFrame: number
  channels: Float32Array[]
}

/** Plays one run of planned clips from storage, holding only a few seconds of sound at a time. */
export class StreamPlayer {
  private voices: Voice[] = []
  private ready: Block[] = []
  private startAt: number | null = null
  private stopped = false
  private readonly playing = new Set<AudioBufferSourceNode>()

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly outFor: (trackId: Id) => AudioNode,
    private readonly read: ReadAudio,
    private readonly onDropout: () => void,
  ) {}

  async prepare(planned: PlannedClip[]): Promise<void> {
    const toFrames = (sec: number) => Math.round(sec * this.ctx.sampleRate)
    this.voices = planned.map((clip) => {
      const startFrame = toFrames(clip.delaySec)
      return {
        trackId: clip.trackId,
        assetId: clip.assetId,
        startFrame,
        offsetFrame: toFrames(clip.offsetSec),
        // Measured from the rounded ends, so clips that touch neither overlap nor leave a gap.
        frames: toFrames(clip.delaySec + clip.durationSec) - startFrame,
        fadeIn: clip.fadeIn,
        fadeOut: clip.fadeOut,
        requested: 0,
      }
    })
    await this.loadUntil(PREPARE_SEC)
  }

  /** Context time at which the run begins, moved to a whole sample so that blocks join exactly. */
  start(startAt: number): void {
    this.startAt = Math.round(startAt * this.ctx.sampleRate) / this.ctx.sampleRate
    for (const block of this.ready) this.schedule(block)
    this.ready = []
  }

  /** Call often while playing. Resolves when the blocks it asked for have arrived. */
  async pump(aheadSec = QUEUE_SEC): Promise<void> {
    if (this.startAt === null || this.stopped) return
    await this.loadUntil(this.ctx.currentTime - this.startAt + aheadSec)
  }

  stop(): void {
    this.stopped = true
    this.ready = []
    for (const source of this.playing) {
      source.stop()
      source.disconnect()
    }
    this.playing.clear()
  }

  private async loadUntil(sec: number): Promise<void> {
    const until = sec * this.ctx.sampleRate
    const loads: Promise<void>[] = []
    for (const voice of this.voices) {
      while (voice.requested < voice.frames && voice.startFrame + voice.requested < until) {
        const frames = Math.min(BLOCK_SEC * this.ctx.sampleRate, voice.frames - voice.requested)
        loads.push(this.load(voice, voice.requested, frames))
        voice.requested += frames
      }
    }
    await Promise.all(loads)
  }

  private async load(voice: Voice, at: number, frames: number): Promise<void> {
    let channels: Float32Array[]
    try {
      channels = await this.read(voice.assetId, voice.offsetFrame + at, frames)
    } catch {
      // Give up on this clip only.
      voice.requested = voice.frames
      if (!this.stopped) this.onDropout()
      return
    }
    if (this.stopped) return
    const length = channels[0]?.length ?? 0
    if (length < frames) voice.requested = voice.frames
    if (length === 0) return
    this.fade(voice, at, channels)
    const block = { trackId: voice.trackId, startFrame: voice.startFrame + at, channels }
    if (this.startAt === null) this.ready.push(block)
    else this.schedule(block)
  }

  /** Ramps the part of a block that lies next to a cut. The block starts at the given frame of the clip. */
  private fade({ frames, fadeIn, fadeOut }: Voice, at: number, channels: Float32Array[]): void {
    const fadeFrames = Math.round(FADE_SEC * this.ctx.sampleRate)
    for (const samples of channels) {
      if (fadeIn) {
        for (let i = 0; i < samples.length && at + i < fadeFrames; i++) samples[i]! *= (at + i) / fadeFrames
      }
      if (fadeOut) {
        const last = frames - 1 - at
        for (let i = Math.max(0, last - fadeFrames); i < samples.length; i++) samples[i]! *= (last - i) / fadeFrames
      }
    }
  }

  private schedule({ trackId, startFrame, channels }: Block): void {
    const { ctx } = this
    const at = this.startAt! + startFrame / ctx.sampleRate
    const isLate = at < ctx.currentTime
    const skip = isLate ? ctx.currentTime + CATCH_UP_SEC - at : 0
    if (isLate) this.onDropout()
    if (skip >= channels[0]!.length / ctx.sampleRate) return

    const buffer = ctx.createBuffer(channels.length, channels[0]!.length, ctx.sampleRate)
    channels.forEach((samples, i) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, i))
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.outFor(trackId))
    source.onended = () => this.playing.delete(source)
    this.playing.add(source)
    source.start(at + skip, skip)
  }
}
