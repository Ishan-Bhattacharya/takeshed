import type { Id, Project } from '../model/project'
import { beatsToSec, secToBeats } from '../model/time'
import { planClicks, planClips } from './plan'
import { scheduleClick, scheduleClips } from './schedule'

const START_DELAY_SEC = 0.05
// Long enough to ride out a busy page. Stopping silences whatever is already queued.
const CLICK_LOOKAHEAD_SEC = 0.3
const CLICK_TIMER_MS = 25

export class Transport {
  private project: Project | null = null
  private playing = false
  private starting = false
  private metronomeOn = false
  /** Where playback last started from, or where it is parked. */
  private anchorSec = 0
  /** Audio-clock time at which anchorSec is heard. */
  private startedAt = 0
  private clicksPlannedToSec = 0
  private sources: AudioBufferSourceNode[] = []
  private clickOut: GainNode | null = null
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(
    private readonly ctx: AudioContext,
    private readonly buffers: Map<Id, AudioBuffer>,
  ) {}

  get isPlaying(): boolean {
    return this.playing
  }

  get positionSec(): number {
    if (!this.playing) return this.anchorSec
    return this.anchorSec + Math.max(0, this.ctx.currentTime - this.startedAt)
  }

  /** Keeps the current beat when the tempo changes, playing or not. */
  setProject(project: Project): void {
    const previous = this.project
    this.project = project
    if (!previous) return
    const tempoChanged = previous.bpm !== project.bpm
    if (!tempoChanged && previous.tracks === project.tracks) return
    const position = this.positionSec
    this.moveTo(tempoChanged ? beatsToSec(secToBeats(position, previous.bpm), project.bpm) : position)
  }

  async play(): Promise<void> {
    if (this.playing || this.starting || !this.project) return
    this.starting = true
    try {
      if (this.ctx.state !== 'running') await this.ctx.resume()
      // stop() may have been called while the context was resuming.
      if (this.starting) this.startAudio()
    } finally {
      this.starting = false
    }
  }

  stop(): void {
    this.starting = false
    if (!this.playing) return
    this.anchorSec = this.positionSec
    this.stopAudio()
  }

  seek(sec: number): void {
    this.moveTo(Math.max(0, sec))
  }

  setMetronome(on: boolean): void {
    if (on === this.metronomeOn) return
    this.metronomeOn = on
    if (!this.playing) return
    this.replaceClickOut()
    this.clicksPlannedToSec = this.positionSec
    this.queueClicks()
  }

  private moveTo(sec: number): void {
    const wasPlaying = this.playing
    if (wasPlaying) this.stopAudio()
    this.anchorSec = sec
    if (wasPlaying) this.startAudio()
  }

  private startAudio(): void {
    if (!this.project) return
    this.startedAt = this.ctx.currentTime + START_DELAY_SEC
    this.clicksPlannedToSec = this.anchorSec
    this.sources = scheduleClips(
      this.ctx,
      this.ctx.destination,
      planClips(this.project, this.anchorSec),
      this.buffers,
      this.startedAt,
    )
    this.replaceClickOut()
    this.playing = true
    this.queueClicks()
    this.timer = setInterval(() => this.queueClicks(), CLICK_TIMER_MS)
  }

  private stopAudio(): void {
    clearInterval(this.timer)
    for (const source of this.sources) {
      source.stop()
      source.disconnect()
    }
    this.sources = []
    this.clickOut?.disconnect()
    this.clickOut = null
    this.playing = false
  }

  /** Swapping the output silences any clicks already queued on the old one. */
  private replaceClickOut(): void {
    this.clickOut?.disconnect()
    this.clickOut = this.ctx.createGain()
    this.clickOut.connect(this.ctx.destination)
  }

  private queueClicks(): void {
    if (!this.project || !this.clickOut) return
    const position = this.positionSec
    // If the timer ran late, skip missed clicks instead of playing them in a burst.
    const from = Math.max(this.clicksPlannedToSec, position)
    const to = position + CLICK_LOOKAHEAD_SEC
    if (to <= from) return
    if (this.metronomeOn) {
      for (const click of planClicks(this.project.bpm, this.project.beatsPerBar, from, to)) {
        scheduleClick(this.ctx, this.clickOut, this.startedAt + click.timeSec - this.anchorSec, click.accent)
      }
    }
    this.clicksPlannedToSec = to
  }
}
