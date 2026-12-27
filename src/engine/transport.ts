import { isAudioClip, type Id, type Project } from '../model/project'
import { beatsToSec, secToBeats } from '../model/time'
import { MIXER_DELAY_SEC, type Mixer } from './mixer'
import { NotePlayer } from './notePlayer'
import { planClicks, planClips } from './plan'
import { timeAfter } from './quirks'
import { scheduleClick } from './schedule'
import { Sounds } from './sounds'
import { StreamPlayer, type ReadAudio } from './streamPlayer'

const START_DELAY_SEC = 0.05
// Long enough to ride out a busy page. Stopping silences whatever is already queued.
const CLICK_LOOKAHEAD_SEC = 0.3
const TIMER_MS = 25
/** Browsers slow down the timers of a page that can't be seen. */
const HIDDEN_NOTES_AHEAD_SEC = 1.5

export interface PlayOptions {
  countInBeats?: number
  silentTrackId?: Id | null
}

/** Whether both would schedule the same audio clips, however they are mixed. Notes don't need a restart. */
function isSameSound(a: Project, b: Project): boolean {
  if (a.tracks === b.tracks) return true
  const sounding = (project: Project) => project.tracks.filter((track) => track.clips.some(isAudioClip))
  const [before, after] = [sounding(a), sounding(b)]
  return before.length === after.length && before.every(({ id, clips }, i) => id === after[i]!.id && clips === after[i]!.clips)
}

export class Transport {
  private project: Project | null = null
  private playing = false
  private starting = false
  private metronomeOn = false
  /** Where playback last started from, or where it is parked. */
  private anchorSec = 0
  /** Audio-clock time at which anchorSec is heard. Infinity while the first audio is still loading. */
  private startedAt = 0
  /** Changes on every start and stop, so that a slow load can tell it is out of date. */
  private run = 0
  private countInTimes: number[] = []
  private silentTrackId: Id | null = null
  private clicksPlannedToSec = 0
  private player: StreamPlayer | null = null
  private notes: NotePlayer | null = null
  private clickOut: GainNode | null = null
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(
    private readonly ctx: AudioContext,
    private readonly mixer: Pick<Mixer, 'setProject' | 'input'>,
    private readonly read: ReadAudio,
    /** Something was played late, because of slow storage or a busy computer. */
    private readonly onDropout: (cause: 'storage' | 'computer') => void,
    private readonly sounds = new Sounds(ctx.sampleRate),
  ) {}

  get isPlaying(): boolean {
    return this.playing
  }

  get positionSec(): number {
    if (!this.playing) return this.anchorSec
    return this.anchorSec + Math.max(0, this.ctx.currentTime - this.startedAt)
  }

  get startedAtSec(): number {
    return this.startedAt
  }

  /** Time left before the position starts moving. */
  get countInSec(): number {
    return this.playing && Number.isFinite(this.startedAt) ? Math.max(0, this.startedAt - this.ctx.currentTime) : 0
  }

  /** Keeps the current beat when the tempo changes, playing or not. Mix changes don't interrupt playback. */
  setProject(project: Project): void {
    const previous = this.project
    this.project = project
    this.mixer.setProject(project)
    if (!previous) return
    const tempoChanged = previous.bpm !== project.bpm
    if (!tempoChanged && isSameSound(previous, project)) {
      this.notes?.setProject(project)
      return
    }
    const position = this.positionSec
    this.moveTo(tempoChanged ? beatsToSec(secToBeats(position, previous.bpm), project.bpm) : position)
  }

  /** Resolves once sound is scheduled. The count-in holds the position and always clicks. A silent track is left out until the next play. */
  async play({ countInBeats = 0, silentTrackId = null }: PlayOptions = {}): Promise<void> {
    if (this.playing || this.starting || !this.project) return
    this.silentTrackId = silentTrackId
    this.starting = true
    try {
      if (this.ctx.state !== 'running') await this.ctx.resume()
      // stop() may have been called while the context was resuming.
      if (this.starting) await this.startAudio(countInBeats)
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
    if (!this.clickOut) return
    this.replaceClickOut()
    this.queueCountIn()
    this.clicksPlannedToSec = this.positionSec
    this.queueClicks()
  }

  private moveTo(sec: number): void {
    const wasPlaying = this.playing
    if (wasPlaying) this.stopAudio()
    this.anchorSec = sec
    if (wasPlaying) void this.startAudio()
  }

  private async startAudio(countInBeats = 0): Promise<void> {
    if (!this.project) return
    const run = ++this.run
    const player = new StreamPlayer(this.ctx, (trackId) => this.mixer.input(trackId), this.read, () => this.onDropout('storage'))
    this.player = player
    this.startedAt = Infinity
    this.playing = true
    const planned = planClips(this.project, this.anchorSec)
    await player.prepare(planned.filter((clip) => clip.trackId !== this.silentTrackId))
    if (run !== this.run) return
    const notes = new NotePlayer(this.ctx, (trackId) => this.mixer.input(trackId), this.sounds, () => this.onDropout('computer'))
    notes.setProject(this.project)
    const now = timeAfter(this.ctx, () => notes.prepare(this.anchorSec))

    const { bpm } = this.project
    const { sampleRate } = this.ctx
    const startAt = now + START_DELAY_SEC + beatsToSec(countInBeats, bpm)
    this.startedAt = Math.round(startAt * sampleRate) / sampleRate
    this.countInTimes = Array.from(
      { length: countInBeats },
      (_, i) => this.startedAt - beatsToSec(countInBeats - i, bpm),
    )
    this.clicksPlannedToSec = this.anchorSec
    // The mixer holds everything back by this much.
    player.start(this.startedAt - MIXER_DELAY_SEC)
    notes.start(this.startedAt - MIXER_DELAY_SEC)
    this.notes = notes
    this.replaceClickOut()
    this.queueCountIn()
    this.tick()
    this.timer = setInterval(() => this.tick(), TIMER_MS)
  }

  private stopAudio(): void {
    this.run++
    clearInterval(this.timer)
    this.player?.stop()
    this.player = null
    this.notes?.stop()
    this.notes = null
    this.countInTimes = []
    this.clickOut?.disconnect()
    this.clickOut = null
    this.playing = false
  }

  private tick(): void {
    void this.player?.pump()
    this.notes?.pump(globalThis.document?.hidden ? HIDDEN_NOTES_AHEAD_SEC : undefined)
    this.queueClicks()
  }

  private queueCountIn(): void {
    this.countInTimes.forEach((at, i) => {
      if (at >= this.ctx.currentTime) scheduleClick(this.ctx, this.clickOut!, at, i % this.project!.beatsPerBar === 0)
    })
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
