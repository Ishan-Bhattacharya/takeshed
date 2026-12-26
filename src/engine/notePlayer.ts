import type { Id, Project, Track } from '../model/project'
import { mixNotes, planNotes } from './planNotes'
import type { Sounds } from './sounds'

/** Short, so that edits are heard soon. */
const PIECE_SEC = 0.1
const AHEAD_SEC = 0.3
/** How far ahead of "now" playback picks up again after the page was too busy. */
const CATCH_UP_SEC = 0.01
/** How long an edit takes to replace what was there. */
const FADE_SEC = 0.005

interface Piece {
  source: AudioBufferSourceNode
  /** After the start of the run. */
  atSec: number
}

/** Plays one run of a project's notes. Every track is mixed here, so the browser plays one sound each. */
export class NotePlayer {
  private project: Project | null = null
  private startAt: number | null = null
  private originFrame = 0
  /** Where in the song the next piece begins. */
  private nextFrame = 0
  private ready: Piece[] = []
  /** Tracks edited since the last piece, as they were. */
  private readonly replaced = new Map<Id, Track>()
  private readonly playing = new Set<AudioBufferSourceNode>()

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly outFor: (trackId: Id) => AudioNode,
    private readonly sounds: Sounds,
    private readonly onDropout: () => void,
    private readonly pieceSec = PIECE_SEC,
  ) {}

  /** Edits are heard from the next piece on. The tempo may not change during a run. */
  setProject(project: Project): void {
    if (this.nextFrame > this.originFrame) {
      for (const track of this.project?.tracks ?? []) {
        const next = project.tracks.find(({ id }) => id === track.id)
        const isEdited = next && (next.clips !== track.clips || next.instrument !== track.instrument)
        if (isEdited && !this.replaced.has(track.id)) this.replaced.set(track.id, track)
      }
    }
    this.project = project
  }

  /** Makes the first notes from this place in the song. Computing new sounds can take a while. */
  prepare(fromSec: number, aheadSec = AHEAD_SEC): void {
    this.originFrame = Math.round(fromSec * this.ctx.sampleRate)
    this.nextFrame = this.originFrame
    this.makeUntil(this.originFrame + Math.ceil(aheadSec * this.ctx.sampleRate))
  }

  /** What was prepared begins when the context's clock reaches startAt. */
  start(startAt: number): void {
    const { sampleRate } = this.ctx
    this.startAt = Math.round(startAt * sampleRate) / sampleRate
    for (const piece of this.ready) this.schedule(piece)
    this.ready = []
  }

  /** Call often while playing. */
  pump(aheadSec = AHEAD_SEC): void {
    if (this.startAt === null) return
    const { sampleRate, currentTime } = this.ctx
    const frameAt = (sec: number) => this.originFrame + Math.ceil((sec - this.startAt!) * sampleRate)
    // After a delay, skip what was missed instead of playing it all at once.
    if (frameAt(currentTime) > this.nextFrame) {
      const missedFrom = this.nextFrame
      this.nextFrame = frameAt(currentTime + CATCH_UP_SEC)
      const hasNotes = (track: Track) =>
        planNotes(track, this.project!.bpm, missedFrom / sampleRate, this.nextFrame / sampleRate).length > 0
      if (this.project?.tracks.some(hasNotes)) this.onDropout()
    }
    this.makeUntil(frameAt(currentTime + aheadSec))
  }

  private makeUntil(until: number): void {
    const frames = Math.round(this.pieceSec * this.ctx.sampleRate)
    while (this.nextFrame < until) {
      for (const track of this.project?.tracks ?? []) this.makePiece(track, frames)
      this.replaced.clear()
      this.nextFrame += frames
    }
  }

  stop(): void {
    this.startAt = null
    this.ready = []
    for (const source of this.playing) {
      source.stop()
      source.disconnect()
    }
    this.playing.clear()
  }

  private makePiece(track: Track, frames: number): void {
    const { ctx, sounds } = this
    const { sampleRate } = ctx
    const mix = (from: Track, length: number) =>
      mixNotes(from, this.project!.bpm, sounds, this.nextFrame, length, sampleRate)
    const old = this.replaced.get(track.id)
    const fadeFrames = Math.round(FADE_SEC * sampleRate)
    const before = old ? mix(old, fadeFrames) : null
    const samples = mix(track, frames) ?? (before && new Float32Array(frames))
    if (!samples) return
    if (old) {
      for (let i = 0; i < fadeFrames; i++) {
        const share = i / fadeFrames
        samples[i] = samples[i]! * share + (before?.[i] ?? 0) * (1 - share)
      }
    }
    const buffer = ctx.createBuffer(1, frames, sampleRate)
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.outFor(track.id))
    const piece = { source, atSec: (this.nextFrame - this.originFrame) / sampleRate }
    if (this.startAt === null) this.ready.push(piece)
    else this.schedule(piece)
  }

  private schedule({ source, atSec }: Piece): void {
    const at = this.startAt! + atSec
    const { currentTime } = this.ctx
    // Making it may have taken too long. What is left of it stays in time.
    const skip = at < currentTime ? currentTime + CATCH_UP_SEC - at : 0
    if (skip > 0) this.onDropout()
    if (skip >= source.buffer!.duration) return
    source.onended = () => this.playing.delete(source)
    this.playing.add(source)
    source.start(at + skip, skip)
  }
}
