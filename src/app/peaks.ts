export const PEAKS_PER_SEC = 200
const SLICE_SAMPLES = 500_000

const letOtherWorkRun = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Loudest sample in each slice of the buffer, across all channels. Pauses often so playback keeps time. */
export async function computePeaks(buffer: AudioBuffer): Promise<Float32Array> {
  const peaks = new Float32Array(Math.ceil(buffer.duration * PEAKS_PER_SEC))
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let from = 0; from < samples.length; from += SLICE_SAMPLES) {
      const to = Math.min(samples.length, from + SLICE_SAMPLES)
      for (let i = from; i < to; i++) {
        const slot = Math.floor((i / buffer.sampleRate) * PEAKS_PER_SEC)
        const level = Math.abs(samples[i]!)
        if (level > peaks[slot]!) peaks[slot] = level
      }
      await letOtherWorkRun()
    }
  }
  return peaks
}
