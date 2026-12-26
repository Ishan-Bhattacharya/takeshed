import type { Project } from '../model/project'
import { Mixer, MIXER_DELAY_SEC, tailSec } from './mixer'
import { planClips, projectEndSec } from './plan'
import { StreamPlayer, type ReadAudio } from './streamPlayer'

export const RENDER_RATE = 48_000
const PAUSE_EVERY_SEC = 2
/** Silence before the song, cut off again. A new compressor starts half closed, and would dull the first note. */
const SETTLE_SEC = 0.5
/** Without pausing, all audio has to be in memory at once. */
const MAX_LOADED_MINUTES = 30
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

/** How long the finished song is, with time for echoes and reverb to fade. */
export const mixLengthSec = (project: Project): number => projectEndSec(project) + tailSec(project)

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
  const skipFrames = Math.round((SETTLE_SEC + MIXER_DELAY_SEC) * RENDER_RATE)
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.round(lengthSec * RENDER_RATE)) + skipFrames, RENDER_RATE)
  const canPause = 'suspend' in ctx
  const planned = planClips(project, 0)
  const loadedMinutes = planned.reduce((sum, clip) => sum + clip.durationSec, 0) / 60
  if (!canPause && loadedMinutes > MAX_LOADED_MINUTES) {
    throw new ExportError("This browser can't export a project this long. Open it in Chrome or Edge instead.")
  }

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
      const mixer = new Mixer(ctx, ctx.destination)
      mixer.setProject(project)
      const player = new StreamPlayer(ctx, (trackId) => mixer.input(trackId), readAll, () => {})
      await player.prepare(planned)
      player.start(SETTLE_SEC)
      await player.pump(canPause ? undefined : lengthSec)
      if (canPause) {
        for (let at = PAUSE_EVERY_SEC; at < lengthSec; at += PAUSE_EVERY_SEC) {
          void ctx.suspend(at).then(async () => {
            // Left paused, an abandoned render is simply thrown away.
            if (signal.aborted) return
            onProgress(at / lengthSec)
            await player.pump()
            await ctx.resume()
          })
        }
      }
      const mix = await ctx.startRendering()
      onProgress(1)
      const side = (channel: number) => mix.getChannelData(channel).subarray(skipFrames)
      resolve([side(0), side(1)])
    }
    run().catch(reject)
  })
}
