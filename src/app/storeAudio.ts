import type { Id } from '../model/project'
import type { PcmStore } from '../storage/pcmStore'
import { PeakBuilder } from './peaks'

const SLICE_FRAMES = 96_000

/**
 * Stores decoded audio, then its waveform. The waveform goes last, so having one means the audio is complete.
 * Waiting for each slice to be written lets playback and the page keep running.
 */
export async function storeAudio(id: Id, buffer: AudioBuffer, store: PcmStore): Promise<Float32Array> {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
  const writer = await store.create(id, channels.length)
  const builder = new PeakBuilder()
  try {
    try {
      for (let from = 0; from < buffer.length; from += SLICE_FRAMES) {
        const slices = channels.map((samples) => samples.subarray(from, from + SLICE_FRAMES))
        const interleaved = new Float32Array(slices[0]!.length * slices.length)
        slices.forEach((samples, channel) => {
          for (let i = 0; i < samples.length; i++) interleaved[i * slices.length + channel] = samples[i]!
        })
        builder.add(slices)
        await writer.append(interleaved)
      }
    } finally {
      const frames = await writer.close()
      if (frames < buffer.length) throw new DOMException('Not all of the audio was stored.', 'QuotaExceededError')
    }
    const peaks = builder.finish()
    await store.savePeaks(id, peaks)
    return peaks
  } catch (error) {
    await store.remove(id).catch(() => {})
    throw error
  }
}
