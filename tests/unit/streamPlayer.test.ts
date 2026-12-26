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
  fadeIn: false,
  fadeOut: false,
  ...change,
})

let ctx: FakeContext
const outs: string[] = []
const outFor = (trackId: string) => {
  outs.push(trackId)
  return {} as AudioNode
}
let onDropout: ReturnType<typeof vi.fn<() => void>>
const player = (read: ReadAudio) =>
  new StreamPlayer(ctx as unknown as BaseAudioContext, outFor, read, onDropout)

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

test('each track plays into its own output', async () => {
  outs.length = 0
  const p = player(readRamp)
  await p.prepare([clip({ durationSec: 1 }), clip({ trackId: 't2', durationSec: 1 })])
  p.start(0)
  expect(outs.sort()).toEqual(['t1', 't2'])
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

const readOnes: ReadAudio = async (_id, _from, frames) => [new Float32Array(frames).fill(1)]
async function played(change: Partial<PlannedClip>): Promise<number[]> {
  const p = player(readOnes)
  await p.prepare([clip(change)])
  p.start(0)
  await p.pump()
  return ctx.sources.flatMap((source) => [...source.samples])
}

test('sound ramps up from silence over 2 ms at a cut start, and down at a cut end', async () => {
  const samples = await played({ durationSec: 1, fadeIn: true, fadeOut: true })
  expect(samples).toHaveLength(48_000)
  expect([samples[0], samples[48], samples[96]]).toEqual([0, 0.5, 1])
  expect([samples.at(-1), samples.at(-49), samples.at(-97)]).toEqual([0, 0.5, 1])
})

test('uncut edges are left exactly as they are', async () => {
  expect(new Set(await played({ durationSec: 1 }))).toEqual(new Set([1]))
})

test('a fade that crosses two blocks is continuous', async () => {
  const samples = await played({ durationSec: 2 + 40 / 48_000, fadeOut: true })
  expect(ctx.sources).toHaveLength(2)
  const steps = samples.slice(1).map((x, i) => Math.abs(x - samples[i]!))
  expect(Math.max(...steps.slice(-200))).toBeCloseTo(1 / 96, 5)
  expect(samples.at(-1)).toBe(0)
})
