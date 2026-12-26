import { encodeWav, resample } from '../engine/wav'

export interface WavRequest {
  sides: [Float32Array, Float32Array]
  fromRate: number
  toRate: number
}
export interface WavReply {
  file: ArrayBuffer
  /** The loudest sample, where 1 is full scale. */
  peak: number
}

self.onmessage = ({ data: { sides, fromRate, toRate } }: MessageEvent<WavRequest>) => {
  const left = resample(sides[0], fromRate, toRate)
  const right = resample(sides[1], fromRate, toRate)
  let peak = 0
  for (const side of [left, right]) for (const sample of side) peak = Math.max(peak, Math.abs(sample))
  const reply: WavReply = { file: encodeWav([left, right], toRate), peak }
  self.postMessage(reply, { transfer: [reply.file] })
}
