import type { Id } from '../model/project'
import { SAMPLE_RATE, type PcmStore } from '../storage/pcmStore'

export const PEAKS_PER_SEC = 200
const SAMPLES_PER_PEAK = SAMPLE_RATE / PEAKS_PER_SEC

/** Turns audio into a waveform outline as it arrives: the loudest sample of any channel, 200 times a second. */
export class PeakBuilder {
  private peaks = new Float32Array(1024)
  private frames = 0

  add(channels: Float32Array[]): void {
    const count = channels[0]!.length
    const needed = Math.ceil((this.frames + count) / SAMPLES_PER_PEAK)
    if (needed > this.peaks.length) {
      const larger = new Float32Array(Math.max(needed, this.peaks.length * 2))
      larger.set(this.peaks)
      this.peaks = larger
    }
    for (const samples of channels) {
      for (let i = 0; i < count; i++) {
        const slot = Math.floor((this.frames + i) / SAMPLES_PER_PEAK)
        const level = Math.abs(samples[i]!)
        if (level > this.peaks[slot]!) this.peaks[slot] = level
      }
    }
    this.frames += count
  }

  finish(): Float32Array {
    return this.peaks.slice(0, Math.ceil(this.frames / SAMPLES_PER_PEAK))
  }
}

/** For audio that was stored without a waveform, such as an interrupted take. */
export async function rebuildPeaks(store: PcmStore, id: Id, channels: number): Promise<Float32Array> {
  const builder = new PeakBuilder()
  const frames = (await store.frameCount(id, channels)) ?? 0
  for (let at = 0; at < frames; at += SAMPLE_RATE * 5) {
    builder.add(await store.read(id, channels, at, SAMPLE_RATE * 5))
  }
  const peaks = builder.finish()
  // Only a shortcut for the next open, which can work it out again.
  await store.savePeaks(id, peaks).catch(() => {})
  return peaks
}
