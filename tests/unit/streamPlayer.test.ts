import { beforeEach, expect, test, vi } from 'vitest'
import type { PlannedClip } from '../../src/engine/plan'
import { StreamPlayer, type ReadAudio } from '../../src/engine/streamPlayer'
import { FakeContext, readRamp } from './fakeAudio'

const clip = (change: Partial<PlannedClip> = {}): PlannedClip => ({
  trackId: 't1',
  assetId: 'a1',
  delaySec: 0,
  offsetSec: 0,
  durationSec: 600,
  ...change,
})

let ctx: FakeContext
let onDropout: ReturnType<typeof vi.fn<() => void>>
const player = (read: ReadAudio) =>
  new StreamPlayer(ctx as unknown as BaseAudioContext, {} as AudioNode, read, onDropout)

beforeEach(() => {
  ctx = new FakeContext()
  onDropout = vi.fn<() => void>()
})

test('blocks follow each other exactly, from the right place in the file', async () => {
  const p = player(readRamp)
  await p.prepare([clip({ delaySec: 1, offsetSec: 0.5, durationSec: 5 })])
  p.start(0.05)
  await p.pump()
  expect(ctx.sources.map((s) => s.startedAt)).toEqual([1.05, 3.05, 5.05].map((t) => expect.closeTo(t, 9)))
  expect(ctx.sources.map((s) => Math.round(s.first * 1e6))).toEqual([24_000, 120_000, 216_000])
  expect(ctx.sources.map((s) => s.duration)).toEqual([2, 2, 1])
})

test('only a few seconds are held at once', async () => {
  const p = player(readRamp)
  await p.prepare([clip()])
  p.start(0)
  let most = 0
  for (; ctx.currentTime < 60; ctx.currentTime += 0.25) {
    await p.pump()
    const held = ctx.sources.filter((s) => s.startedAt + s.duration > ctx.currentTime)
    most = Math.max(most, held.reduce((sum, s) => sum + s.duration, 0))
  }
  expect(most).toBeLessThanOrEqual(8)
  expect(onDropout).not.toHaveBeenCalled()
})

test('a slow disk is reported and playback catches up in time', async () => {
  let release!: () => void
  const read: ReadAudio = async (id, from, frames) => {
    if (from === 96_000) await new Promise<void>((resolve) => (release = resolve))
    return readRamp(id, from, frames)
  }
  const p = player(read)
  await p.prepare([clip({ durationSec: 6 })])
  p.start(0)
  const pumping = p.pump()
  ctx.currentTime = 2.5
  await vi.waitFor(() => release())
  await pumping
  expect(onDropout).toHaveBeenCalledOnce()
  const late = ctx.sources.find((s) => Math.round(s.first * 1e6) === 96_000)!
  // Whatever the clock says, the sound is where it would have been.
  expect(late.startedAt - late.offset).toBeCloseTo(2, 6)
  expect(late.startedAt).toBeGreaterThanOrEqual(2.5)
  expect(ctx.sources.find((s) => Math.round(s.first * 1e6) === 192_000)!.startedAt).toBeCloseTo(4, 9)
})

test('stopping silences everything, including blocks still loading', async () => {
  const p = player(readRamp)
  await p.prepare([clip()])
  p.start(0)
  const pumping = p.pump()
  p.stop()
  await pumping
  expect(ctx.sources).toHaveLength(1)
  expect(ctx.sources[0]!.stopped).toBe(true)
})

test('audio that ends early, or cannot be read, does not break the rest', async () => {
  const read: ReadAudio = async (id, from, frames) => {
    if (id === 'short') return [new Float32Array(Math.max(0, Math.min(frames, 48_000 - from)))]
    if (id === 'broken') throw new Error('unreadable')
    return readRamp(id, from, frames)
  }
  const p = player(read)
  await p.prepare([clip({ assetId: 'short' }), clip({ assetId: 'broken' }), clip({ durationSec: 4 })])
  p.start(0)
  await p.pump()
  expect(ctx.sources.map((s) => s.duration).sort()).toEqual([1, 2, 2])
  expect(onDropout).toHaveBeenCalledOnce()
})
