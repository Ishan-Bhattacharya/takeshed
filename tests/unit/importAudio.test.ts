import { beforeEach, expect, test, vi } from 'vitest'
import { importAudio, TRACK_COLORS } from '../../src/app/importAudio'
import type { PcmStore } from '../../src/storage/pcmStore'

const file = (name: string, content: string) => new File([content], name)
const good = file('kick.wav', 'ok')
const broken = file('broken.mp3', 'bad')
const good2 = file('vocal.wav', 'ok')

const LENGTH = 120_000 // 2.5 s
const left = Float32Array.from({ length: LENGTH }, (_, i) => i / LENGTH)
const right = left.map((x) => -x)

const decode = vi.fn(async (data: ArrayBuffer) => {
  if (new TextDecoder().decode(data) === 'bad') throw new DOMException('', 'EncodingError')
  return {
    duration: 2.5,
    length: LENGTH,
    numberOfChannels: 2,
    getChannelData: (i: number) => (i ? right : left),
  } as unknown as AudioBuffer
})

let stored: Map<string, number[]>
let peaks: Map<string, Float32Array>
let roomForSamples: number
let store: PcmStore

beforeEach(() => {
  stored = new Map()
  peaks = new Map()
  roomForSamples = Infinity
  store = {
    create: async (id: string) => {
      const samples: number[] = []
      stored.set(id, samples)
      return {
        append: async (data: Float32Array) => {
          if (samples.length + data.length > roomForSamples) throw new DOMException('', 'QuotaExceededError')
          for (const x of data) samples.push(x)
        },
        close: async () => samples.length / 2,
      }
    },
    savePeaks: async (id: string, data: Float32Array) => void peaks.set(id, data),
    remove: async (id: string) => void (stored.delete(id), peaks.delete(id)),
  } as unknown as PcmStore
})
const run = (files: File[], firstColorIndex = 0) => importAudio(files, { decode, store, firstColorIndex })

test('one bad file does not block the others', async () => {
  const r = await run([good, broken, good2])
  expect(r.added.map((a) => a.command.track.name)).toEqual(['kick', 'vocal'])
  expect(r.failed).toEqual([{ name: 'broken.mp3', reason: 'unreadable' }])
})

test('a file that does not fit is not added, and leaves nothing behind', async () => {
  roomForSamples = LENGTH
  const r = await run([good])
  expect(r.added).toEqual([])
  expect(r.failed).toEqual([{ name: 'kick.wav', reason: 'storage' }])
  expect(stored.size + peaks.size).toBe(0)
})

test('the track holds the whole file from beat 0, stored sample for sample with its waveform', async () => {
  const r = await run([good])
  const { command, peaks: drawn } = r.added[0]!
  expect(command.asset).toMatchObject({ name: 'kick.wav', durationSec: 2.5, channels: 2 })
  expect(command.track.clips).toHaveLength(1)
  expect(command.track.clips[0]).toMatchObject({ assetId: command.asset.id, startBeat: 0, offsetSec: 0, durationSec: 2.5 })
  const samples = stored.get(command.asset.id)!
  expect(samples).toHaveLength(LENGTH * 2)
  expect([samples[200_000], samples[200_001]]).toEqual([left[100_000], right[100_000]])
  expect(drawn).toHaveLength(500)
  expect(peaks.get(command.asset.id)).toEqual(drawn)
})

test('colours continue from the given index and wrap around', async () => {
  const r = await run([good, good2], 7)
  expect(TRACK_COLORS).toHaveLength(8)
  expect(r.added.map((a) => a.command.track.color)).toEqual([TRACK_COLORS[7], TRACK_COLORS[0]])
})
