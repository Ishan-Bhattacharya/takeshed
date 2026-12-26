import { isAudible } from '../model/mix'
import { clipDurationSec } from '../model/clips'
import type { Project } from '../model/project'
import { Mixer, MIXER_DELAY_SEC, tailSec } from './mixer'
import { NotePlayer } from './notePlayer'
import { planClips, projectEndSec } from './plan'
import { notesEndSec } from './planNotes'
import { Sounds } from './sounds'
import { StreamPlayer, type ReadAudio } from './streamPlayer'

export const RENDER_RATE = 48_000
const PAUSE_EVERY_SEC = 2
/** How often to look at a render that can't pause. */
const WATCH_MS = 100
/** Notes are ready until well past the next pause. Every piece waiting to play costs time. */
const NOTES_AHEAD_SEC = PAUSE_EVERY_SEC * 1.5
/** Silence before the song, cut off again. A new compressor starts half closed, and would dull the first note. */
const SETTLE_SEC = 0.5
/**
 * Without pausing, all recorded and imported audio has to be in memory at once. Notes are not counted: 80 minutes of
 * them take about 1.5 GB.
 */
const MAX_LOADED_MINUTES = 30
const MAX_GROUPS = 3
/** Every group needs memory for the whole song. This much sound takes about 700 MB. */
const MAX_RENDERED_SEC = 1860
/** Clip lengths are rounded, so a read may run past the end of its file by a sample or two. */
const SHORT_BY_FRAMES = 100

export interface RenderOptions {
  signal: AbortSignal
  /** From 0 to 1. */
  onProgress(fraction: number): void
}

/** Thrown with a message meant for the person exporting. */
export class ExportError extends Error {
  override name = 'ExportError'
}

/** How long the finished song is, with time for notes, echoes and reverb to fade. */
export const mixLengthSec = (project: Project): number => {
  const heard = { ...project, tracks: project.tracks.filter((track) => isAudible(project, track)) }
  return Math.max(projectEndSec(project), notesEndSec(heard)) + tailSec(project)
}

/**
 * The whole song through the same player and mixer as playback, in stereo at 48 kHz.
 * Fails if any audio can't be read, so that a file never has an unexpected gap. Audio that read gives
 * as no channels at all is known to be missing, and stays silent.
 */
export async function renderMix(
  project: Project,
  read: ReadAudio,
  { signal, onProgress }: RenderOptions,
): Promise<[left: Float32Array, right: Float32Array]> {
  signal.throwIfAborted()
  const lengthSec = mixLengthSec(project)
  const heard = project.tracks.filter((track) => track.clips.length > 0 && isAudible(project, track))
  const audioClips = heard.flatMap((track) => (track.instrument ? [] : track.clips))
  const audioMinutes = audioClips.reduce((sum, clip) => sum + clipDurationSec(clip, project.bpm), 0) / 60
  if (!canPause() && audioMinutes > MAX_LOADED_MINUTES) {
    throw new ExportError(
      "This browser can't export this much audio. In Projects, save it as a file, then open that in Chrome or Edge.",
    )
  }

  // Each group renders on a processor core of its own. Volume and reverb act on every track separately,
  // so the groups add up to exactly what one mixer would give.
  const count = groupCount(lengthSec, heard.length, navigator.hardwareConcurrency)
  const groups = Array.from({ length: count }, (_, group) => heard.filter((_track, i) => i % count === group))
  const done = groups.map(() => 0)
  // Ends the other groups when one fails.
  const failure = new AbortController()
  const either = AbortSignal.any([signal, failure.signal])
  try {
    const parts = await Promise.all(
      groups.map((tracks, group) =>
        renderPart({ ...project, tracks }, lengthSec, read, {
          signal: either,
          onProgress(fraction) {
            done[group] = fraction
            onProgress(done.reduce((sum, each) => sum + each, 0) / count)
          },
        }),
      ),
    )
    const [mix, ...others] = parts
    for (const part of others) {
      part.forEach((side, channel) => {
        const sum = mix![channel]!
        for (let i = 0; i < sum.length; i++) sum[i]! += side[i]!
      })
    }
    return mix!
  } catch (error) {
    failure.abort()
    throw error
  }
}

/** How many parts to render at once. */
export const groupCount = (lengthSec: number, tracks: number, cores: number): number =>
  Math.max(1, Math.min(MAX_GROUPS, cores - 1, tracks, Math.floor(MAX_RENDERED_SEC / lengthSec)))

const canPause = () => 'suspend' in OfflineAudioContext.prototype

function renderPart(
  project: Project,
  lengthSec: number,
  read: ReadAudio,
  { signal, onProgress }: RenderOptions,
): Promise<[left: Float32Array, right: Float32Array]> {
  const skipFrames = Math.round((SETTLE_SEC + MIXER_DELAY_SEC) * RENDER_RATE)
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.round(lengthSec * RENDER_RATE)) + skipFrames, RENDER_RATE)
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    const readAll: ReadAudio = async (assetId, from, frames) => {
      const fail = () => {
        const name = project.assets[assetId]?.name ?? 'an audio file'
        reject(new ExportError(`Couldn't read ${name}, so nothing was exported.`))
      }
      try {
        const channels = await read(assetId, from, frames)
        if (channels.length > 0 && channels[0]!.length < frames - SHORT_BY_FRAMES) fail()
        return channels
      } catch (error) {
        fail()
        throw error
      }
    }

    const run = async () => {
      const out = new GainNode(ctx)
      out.connect(ctx.destination)
      const mixer = new Mixer(ctx, out)
      mixer.setProject(project)
      const player = new StreamPlayer(ctx, (trackId) => mixer.input(trackId), readAll, () => {})
      await player.prepare(planClips(project, 0))
      player.start(SETTLE_SEC)
      const notes = new NotePlayer(ctx, (trackId) => mixer.input(trackId), new Sounds(RENDER_RATE), () => {}, PAUSE_EVERY_SEC)
      notes.setProject(project)
      notes.prepare(0, canPause() ? NOTES_AHEAD_SEC : lengthSec)
      notes.start(SETTLE_SEC)
      await player.pump(canPause() ? undefined : lengthSec + SETTLE_SEC)
      signal.throwIfAborted()
      // The browser keeps a render that never finishes, so an abandoned one runs on, with nothing to do.
      const abandon = () => {
        player.stop()
        notes.stop()
        out.disconnect()
      }
      let watching: ReturnType<typeof setInterval> | undefined
      if (!canPause()) {
        signal.addEventListener('abort', abandon, { once: true })
        watching = setInterval(() => {
          if (!signal.aborted) onProgress(Math.min(1, ctx.currentTime / (lengthSec + SETTLE_SEC)))
        }, WATCH_MS)
      } else {
        for (let at = PAUSE_EVERY_SEC; at < lengthSec; at += PAUSE_EVERY_SEC) {
          void ctx.suspend(at).then(async () => {
            try {
              if (!signal.aborted) {
                onProgress(at / lengthSec)
                await player.pump()
                notes.pump(NOTES_AHEAD_SEC)
              }
            } catch (error) {
              reject(error)
            }
            if (signal.aborted) abandon()
            await ctx.resume()
          })
        }
      }
      const mix = await ctx.startRendering().finally(() => clearInterval(watching))
      onProgress(1)
      const side = (channel: number) => mix.getChannelData(channel).subarray(skipFrames)
      resolve([side(0), side(1)])
    }
    run().catch(reject)
  })
}
