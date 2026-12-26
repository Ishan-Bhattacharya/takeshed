import { SAMPLE_RATE } from '../storage/pcmStore'

/** Samples as they are stored: 32-bit, so nothing is lost. */
const FLOAT = 3
const BITS = 32
const SAMPLE_BYTES = BITS / 8
const HEADER_BYTES = 58
/** The largest size a WAV can state. Programs take longer ones to run to the end of the file. */
const MAX_SIZE = 0xffff_ffff

/** Goes before interleaved samples to make a WAV file of them. */
export function floatWavHeader(channels: number, dataBytes: number): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(HEADER_BYTES)
  const view = new DataView(header.buffer)
  const text = (at: number, value: string) => header.set(new TextEncoder().encode(value), at)
  text(0, 'RIFF')
  view.setUint32(4, Math.min(MAX_SIZE, HEADER_BYTES - 8 + dataBytes), true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 18, true)
  view.setUint16(20, FLOAT, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * channels * SAMPLE_BYTES, true)
  view.setUint16(32, channels * SAMPLE_BYTES, true)
  view.setUint16(34, BITS, true)
  // Formats other than plain integers must also state their length.
  text(38, 'fact')
  view.setUint32(42, 4, true)
  view.setUint32(46, Math.min(MAX_SIZE, dataBytes / (channels * SAMPLE_BYTES)), true)
  text(50, 'data')
  view.setUint32(54, Math.min(MAX_SIZE, dataBytes), true)
  return header
}

/** The samples in a file that floatWavHeader began. */
export async function readFloatWav(wav: Blob, channels: number): Promise<Blob> {
  const header = new Uint8Array(await wav.slice(0, HEADER_BYTES).arrayBuffer())
  const samples = wav.slice(HEADER_BYTES)
  const expected = floatWavHeader(channels, samples.size)
  if (samples.size % (channels * SAMPLE_BYTES) !== 0 || expected.some((byte, i) => byte !== header[i])) {
    throw new Error('Not audio that Takeshed saved.')
  }
  return samples
}
