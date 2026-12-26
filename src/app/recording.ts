import { MicrophoneError, type Microphone } from '../engine/microphone'
import { applyCommand, type Command } from '../model/commands'
import { createTrack, usedAssetIds, type AudioAsset, type AudioClip, type Id, type Project, type Track } from '../model/project'
import { secToBeats } from '../model/time'
import { SAMPLE_RATE, type PcmStore } from '../storage/pcmStore'
import type { TakeJournal, TakeNote } from '../storage/takeJournal'
import { TRACK_COLORS } from './importAudio'
import { rebuildPeaks } from './peaks'

const MIN_TAKE_SEC = 0.1
export const FIRST_SOUND_WAIT_MS = 5000
const BYTES_PER_MINUTE = SAMPLE_RATE * Float32Array.BYTES_PER_ELEMENT * 60
const LOW_STORAGE_MINUTES = 10

export type RecordingState = 'off' | 'starting' | 'counting' | 'recording' | 'finishing'
type EndReason = 'stopped' | 'unplugged' | 'full' | 'interrupted'

const END_CAUSES: Record<Exclude<EndReason, 'stopped'>, string> = {
  unplugged: 'The microphone was unplugged or disconnected, so recording stopped.',
  full: 'Your browser ran out of storage space, so recording stopped.',
  interrupted: 'Your computer paused audio, so recording stopped.',
}

export const MICROPHONE_MESSAGES: Record<MicrophoneError['reason'], string> = {
  denied: "Tapeyard isn't allowed to use your microphone. Allow it in your browser's site settings, then try again.",
  missing: 'No microphone found. Connect one, then try again.',
  busy: "Your microphone couldn't be started. Another app may be using it.",
  unknown: "Your microphone couldn't be started. Try again, or choose another one in input settings.",
}
export const microphoneMessage = (error: unknown) =>
  MICROPHONE_MESSAGES[error instanceof MicrophoneError ? error.reason : 'unknown']

/** The take as it grows, for drawing. */
export interface LiveTake {
  trackId: Id
  startBeat: number
  /** Null during the count-in. */
  offsetSec: number | null
  /** 200 a second, from the first recorded sample. */
  peaks: number[]
}

export interface RecorderDeps {
  ctx: AudioContext
  transport: {
    readonly positionSec: number
    readonly startedAtSec: number
    play(options: { countInBeats: number; silentTrackId: Id }): Promise<void>
    stop(): void
  }
  store: PcmStore
  journal: TakeJournal
  openMicrophone(): Promise<Microphone>
  /** From a sound being scheduled to the musician's response to it being captured. */
  latencySec(microphone: Microphone): number
  getProject(): Project
  getArmedTrack(): Id | null
  dispatch(command: Command): void
  addAudio(asset: AudioAsset, peaks: Float32Array): void
  /** Saves the project, which now holds this take. False if that failed. */
  save(assetId: Id): Promise<boolean>
  onState(state: RecordingState): void
  onMessage(message: string): void
}

interface TakeTiming {
  frames: number
  firstFrame: number
  startedAtSec: number
  latencySec: number
}

const offsetOf = ({ firstFrame, startedAtSec, latencySec }: Omit<TakeTiming, 'frames'>) =>
  Math.max(0, startedAtSec - firstFrame / SAMPLE_RATE + latencySec)

/** The part of a recording to keep: after the count-in, moved back by the delay. Null if there is next to nothing. */
export function takeClip(timing: TakeTiming): { offsetSec: number; durationSec: number } | null {
  return clipFrom(timing.frames, offsetOf(timing))
}

function clipFrom(frames: number, offsetSec: number) {
  const durationSec = frames / SAMPLE_RATE - offsetSec
  return durationSec >= MIN_TAKE_SEC ? { offsetSec, durationSec } : null
}

const newTrack = (project: Project, name: string): Track =>
  createTrack({
    id: crypto.randomUUID(),
    name,
    color: TRACK_COLORS[project.tracks.length % TRACK_COLORS.length]!,
  })

function nextTakeName(project: Project): string {
  const names = [...project.tracks, ...Object.values(project.assets)].map((item) => item.name)
  const numbers = names.map((name) => Number(/^Recording (\d+)$/.exec(name)?.[1] ?? 0))
  return `Recording ${Math.max(0, ...numbers) + 1}`
}

function addTake(note: TakeNote, part: { offsetSec: number; durationSec: number }, frames: number) {
  const asset: AudioAsset = { id: note.assetId, name: note.name, durationSec: frames / SAMPLE_RATE, channels: 1 }
  const clip: AudioClip = { id: crypto.randomUUID(), assetId: asset.id, startBeat: note.startBeat, ...part }
  return { type: 'addClip', trackId: note.trackId, clip, asset } satisfies Command
}

/** Puts back takes that were interrupted before their project was saved. */
export async function recoverTakes(
  project: Project,
  notes: TakeNote[],
  store: PcmStore,
): Promise<{ project: Project; recovered: string[] }> {
  const recovered: string[] = []
  for (const note of notes) {
    if (note.offsetSec === null || usedAssetIds(project).has(note.assetId)) continue
    const frames = (await store.frameCount(note.assetId, 1)) ?? 0
    const part = clipFrom(frames, note.offsetSec)
    if (!part) continue
    let { trackId } = note
    if (!project.tracks.some((track) => track.id === trackId)) {
      const track = newTrack(project, note.name)
      trackId = track.id
      project = applyCommand(project, { type: 'addEmptyTrack', track })
    }
    project = applyCommand(project, addTake({ ...note, trackId }, part, frames))
    recovered.push(note.name)
  }
  return { project, recovered }
}

export function createRecorder(deps: RecorderDeps) {
  let running: Promise<void> | null = null
  let end: (reason: EndReason) => void = () => {}
  let live: LiveTake | null = null

  async function warnIfStorageIsLow(): Promise<void> {
    if (await deps.store.hasRoomFor(LOW_STORAGE_MINUTES * BYTES_PER_MINUTE)) return
    deps.onMessage(`Storage space is low. There is room for less than ${LOW_STORAGE_MINUTES} minutes of recording.`)
  }

  async function run(): Promise<void> {
    let reason: EndReason | null = null
    const ended = new Promise<void>((resolve) => {
      end = (why) => {
        reason ??= why
        resolve()
      }
    })
    const hasEnded = () => reason !== null

    let microphone: Microphone
    try {
      microphone = await deps.openMicrophone()
    } catch (error) {
      deps.onMessage(microphoneMessage(error))
      return
    }
    if (hasEnded()) return void (await microphone.stop())

    const { ctx, store, journal, transport } = deps
    const project = deps.getProject()
    const armed = project.tracks.find((track) => track.id === deps.getArmedTrack() && !track.instrument)
    const name = nextTakeName(project)
    const track = armed ?? newTrack(project, name)
    const note: TakeNote = {
      assetId: crypto.randomUUID(),
      projectId: project.id,
      trackId: track.id,
      name,
      startBeat: secToBeats(transport.positionSec, project.bpm),
      offsetSec: null,
    }
    const onStateChange = () => {
      if (ctx.state !== 'running') end('interrupted')
    }
    let countIn: ReturnType<typeof setTimeout> | undefined
    let writer: Awaited<ReturnType<PcmStore['create']>> | null = null
    /** True while there is nothing worth keeping. */
    let discard = true

    try {
      await warnIfStorageIsLow()
      if (!armed) deps.dispatch({ type: 'addEmptyTrack', track })
      const take: LiveTake = { trackId: track.id, startBeat: note.startBeat, offsetSec: null, peaks: [] }
      live = take
      // Without the note, the audio could not be recovered, so it comes first.
      await journal.put(note)
      writer = await store.create(note.assetId, 1)
      writer.onError(() => end('full'))
      microphone.onEnded(() => end('unplugged'))
      ctx.addEventListener('statechange', onStateChange)

      microphone.onLevel((peaks) => take.peaks.push(...peaks))
      const firstFrame = await withTimeout(microphone.record(writer.takePort()), FIRST_SOUND_WAIT_MS)
      if (!hasEnded()) {
        // The old takes on this track stay quiet, so a new one isn't performed against them.
        await transport.play({ countInBeats: project.beatsPerBar, silentTrackId: track.id })
        const { startedAtSec } = transport
        const updateNote = async () => {
          note.offsetSec = offsetOf({ firstFrame, startedAtSec, latencySec: deps.latencySec(microphone) })
          // If this fails the take still finishes normally; only recovery after a crash is affected.
          await journal.put({ ...note }).catch(() => {})
        }
        // Written before the count-in ends, so the take can be recovered even if the page freezes from here on.
        await updateNote()
        if (!hasEnded()) deps.onState('counting')
        countIn = setTimeout(
          () => {
            // The browser's own delay figures settle once sound is playing.
            void updateNote()
            take.offsetSec = note.offsetSec
            if (!hasEnded()) deps.onState('recording')
          },
          Math.max(0, startedAtSec - ctx.currentTime) * 1000,
        )
      }
      await ended
      deps.onState('finishing')
      clearTimeout(countIn)
      transport.stop()
      const { skippedFrames } = await microphone.stop()
      const frames = await writer.close()

      // No offset means that playback never began.
      const part = note.offsetSec === null ? null : clipFrom(frames, note.offsetSec)
      if (reason && reason !== 'stopped') {
        const outcome = part ? 'What you recorded is kept.' : 'Nothing was recorded, because the take had not begun.'
        deps.onMessage(`${END_CAUSES[reason]} ${outcome}`)
      }
      if (!part) return
      discard = false
      const command = addTake(note, part, frames)
      deps.addAudio(command.asset, await rebuildPeaks(store, note.assetId, 1))
      deps.dispatch(command)
      if (skippedFrames > 0) {
        const ms = Math.round((skippedFrames / SAMPLE_RATE) * 1000)
        deps.onMessage(`Your computer couldn't keep up, so ${ms} ms of this take is silent. The rest is in time.`)
      }
      // Until the project is safely stored, the note is what protects the take.
      if (await deps.save(note.assetId)) await journal.remove(note.assetId).catch(() => {})
    } catch {
      deps.onMessage(
        discard
          ? "Recording couldn't start. Check your microphone and storage space, then try again."
          : "Your take is stored, but couldn't be added to the project. Reload the page to get it back.",
      )
    } finally {
      live = null
      clearTimeout(countIn)
      ctx.removeEventListener('statechange', onStateChange)
      await microphone.stop()
      if (discard) {
        transport.stop()
        await writer?.close()
        if (!armed) deps.dispatch({ type: 'removeTrack', trackId: track.id })
        await store.remove(note.assetId).catch(() => {})
        await journal.remove(note.assetId).catch(() => {})
      }
    }
  }

  return {
    get live(): LiveTake | null {
      return live
    },
    /** Starts a take, or ends the one in progress. Resolves when nothing is recording any more. */
    toggle(): Promise<void> {
      if (running) {
        end('stopped')
        return running
      }
      deps.onState('starting')
      running = run().finally(() => {
        running = null
        deps.onState('off')
      })
      return running
    },
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
