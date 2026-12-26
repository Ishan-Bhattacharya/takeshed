export const PEAKS_PER_SEC = 200

const cache = new WeakMap<AudioBuffer, Float32Array>()

/** Loudest sample in each slice of the buffer, across all channels. */
export function peaksFor(buffer: AudioBuffer): Float32Array {
  const cached = cache.get(buffer)
  if (cached) return cached
  const peaks = new Float32Array(Math.ceil(buffer.duration * PEAKS_PER_SEC))
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel)
    for (let i = 0; i < samples.length; i++) {
      const slot = Math.floor((i / buffer.sampleRate) * PEAKS_PER_SEC)
      const level = Math.abs(samples[i]!)
      if (level > peaks[slot]!) peaks[slot] = level
    }
  }
  cache.set(buffer, peaks)
  return peaks
}
