/// Runs on the audio thread. Sends microphone samples straight to storage, so a busy page cannot cause gaps.
import type { SinkMessage } from '../storage/pcm.worker'

// TypeScript has no library for this scope.
declare const currentFrame: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void

const BATCH_FRAMES = 2048
/** 200 a second at 48 kHz, the same as stored waveforms. */
const FRAMES_PER_PEAK = 240
/** Sends levels 20 times a second. */
const PEAKS_PER_MESSAGE = 10
/** Browsers often skip a buffer while a device starts. The count-in is at least this long, so it is not worth reporting. */
const SETTLING_FRAMES = 24_000

export type CaptureRequest = { sink: MessagePort } | { stop: true }
export type CaptureReply = { firstFrame: number } | { peaks: Float32Array } | { endFrame: number; skippedFrames: number }

class CaptureProcessor extends AudioWorkletProcessor {
  private sink: MessagePort | null = null
  private started = false
  private stopped = false
  private batch = new Float32Array(BATCH_FRAMES)
  private filled = 0
  private peaks = new Float32Array(PEAKS_PER_MESSAGE)
  private peakFrames = 0
  private firstFrame = 0
  /** Clock time at which the audio taken so far ends. */
  private endFrame = 0
  private skippedFrames = 0

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<CaptureRequest>) => {
      if ('sink' in data) this.sink = data.sink
      else this.stop()
    }
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false
    const input = inputs[0]?.[0]
    // Nothing arrives until the microphone is running.
    if (!input && !this.started) return true
    if (this.sink && !this.started) {
      this.started = true
      this.peaks.fill(0)
      this.peakFrames = 0
      this.firstFrame = currentFrame
      this.endFrame = currentFrame
      this.reply({ firstFrame: currentFrame })
    }
    if (this.started) this.fillGap()
    // Once a take is running, a missing block counts as silence, so that everything after it stays in time.
    const samples = input ?? new Float32Array(128)
    // Counted, not read from the clock, which can repeat a step and then catch up without losing any audio.
    this.endFrame += samples.length
    this.measure(samples)
    if (this.sink) this.store(samples, this.sink)
    return true
  }

  /** The browser can skip blocks. Silence in their place keeps everything after them in time. */
  private fillGap(): void {
    const missing = currentFrame - this.endFrame
    if (missing <= 0) return
    if (this.endFrame - this.firstFrame >= SETTLING_FRAMES) this.skippedFrames += missing
    this.endFrame += missing
    const silence = new Float32Array(missing)
    this.measure(silence)
    this.store(silence, this.sink!)
  }

  private measure(samples: Float32Array): void {
    for (const sample of samples) {
      const slot = Math.floor(this.peakFrames / FRAMES_PER_PEAK)
      this.peaks[slot] = Math.max(this.peaks[slot]!, Math.abs(sample))
      if (++this.peakFrames < FRAMES_PER_PEAK * PEAKS_PER_MESSAGE) continue
      this.reply({ peaks: this.peaks }, [this.peaks.buffer])
      this.peaks = new Float32Array(PEAKS_PER_MESSAGE)
      this.peakFrames = 0
    }
  }

  private store(samples: Float32Array, sink: MessagePort): void {
    for (let from = 0; from < samples.length; ) {
      const count = Math.min(samples.length - from, BATCH_FRAMES - this.filled)
      this.batch.set(samples.subarray(from, from + count), this.filled)
      this.filled += count
      from += count
      if (this.filled === BATCH_FRAMES) this.send(sink)
    }
  }

  private send(sink: MessagePort): void {
    const message: SinkMessage = { samples: this.batch.slice(0, this.filled) }
    sink.postMessage(message, [message.samples.buffer])
    this.filled = 0
  }

  private stop(): void {
    if (this.stopped) return
    this.stopped = true
    if (this.sink) {
      if (this.filled > 0) this.send(this.sink)
      const end: SinkMessage = { end: true }
      this.sink.postMessage(end)
    }
    this.reply({ endFrame: this.endFrame, skippedFrames: this.skippedFrames })
  }

  private reply(message: CaptureReply, transfer: Transferable[] = []): void {
    this.port.postMessage(message, transfer)
  }
}

registerProcessor('capture', CaptureProcessor)
