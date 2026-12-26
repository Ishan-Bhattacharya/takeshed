import { beforeEach, expect, test, vi } from 'vitest'
import { importAudio, TRACK_COLORS } from '../../src/app/importAudio'

const file = (name: string, content: string) => new File([content], name)
const good = file('kick.wav', 'ok')
const broken = file('broken.mp3', 'bad')
const good2 = file('vocal.wav', 'ok')

const decode = vi.fn(async (data: ArrayBuffer) => {
  const text = new TextDecoder().decode(data)
  // Real decoding detaches the buffer it is given.
  structuredClone(data, { transfer: [data] })
  if (text === 'bad') throw new DOMException('', 'EncodingError')
  return { duration: 2.5, numberOfChannels: 2 } as AudioBuffer
})
const assets = { put: vi.fn(async (_id: string, _data: Blob) => {}), get: vi.fn(async () => null), keepOnly: vi.fn(async () => {}) }
const deps = { decode, assets, firstColorIndex: 0 }

beforeEach(() => {
  vi.clearAllMocks()
})

test('one bad file does not block the others', async () => {
  const r = await importAudio([good, broken, good2], deps)
  expect(r.added.map((a) => a.command.track.name)).toEqual(['kick', 'vocal'])
  expect(r.failed).toEqual([{ name: 'broken.mp3', reason: 'unreadable' }])
})

test('a file that cannot be stored is not added', async () => {
  assets.put.mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'))
  const r = await importAudio([good], deps)
  expect(r.added).toEqual([])
  expect(r.failed).toEqual([{ name: 'kick.wav', reason: 'storage' }])
})

test('the track holds the whole file from beat 0, and the original bytes are stored', async () => {
  const r = await importAudio([good], deps)
  const { track, asset } = r.added[0]!.command
  expect(asset).toMatchObject({ name: 'kick.wav', durationSec: 2.5, channels: 2 })
  expect(track.clips).toHaveLength(1)
  expect(track.clips[0]).toMatchObject({ assetId: asset.id, startBeat: 0, offsetSec: 0, durationSec: 2.5 })
  const [id, blob] = assets.put.mock.calls[0]!
  expect(id).toBe(asset.id)
  expect(await blob.text()).toBe('ok')
})

test('colours continue from the given index and wrap around', async () => {
  const r = await importAudio([good, good2], { ...deps, firstColorIndex: 7 })
  expect(TRACK_COLORS).toHaveLength(8)
  expect(r.added.map((a) => a.command.track.color)).toEqual([TRACK_COLORS[7], TRACK_COLORS[0]])
})
