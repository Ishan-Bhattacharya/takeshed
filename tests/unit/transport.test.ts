import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Transport } from '../../src/engine/transport'
import { createProject, type Project } from '../../src/model/project'
import { secToBeats } from '../../src/model/time'

const p: Project = {
  ...createProject(),
  assets: { a1: { id: 'a1', name: 'tone.wav', durationSec: 60, channels: 1 } },
  tracks: [
    {
      id: 't1',
      name: 'tone',
      color: '#c8553d',
      clips: [{ id: 'c1', assetId: 'a1', startBeat: 0, offsetSec: 0, durationSec: 60 }],
    },
  ],
}

class FakeContext {
  currentTime = 0
  state = 'suspended'
  destination = {}
  sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = []
  clickTimes: number[] = []
  resume = vi.fn(async () => {
    this.state = 'running'
  })

  private node<T extends object>(extra: T) {
    return { connect: vi.fn((next: unknown) => next), disconnect: vi.fn(), ...extra }
  }
  createGain() {
    return this.node({ gain: { value: 1, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } })
  }
  createBufferSource() {
    const source = this.node({ buffer: null, start: vi.fn(), stop: vi.fn() })
    this.sources.push(source)
    return source
  }
  createOscillator() {
    return this.node({ frequency: { value: 0 }, start: (at: number) => this.clickTimes.push(at), stop: vi.fn() })
  }
}

let ctx: FakeContext
let t: Transport

/** Moves the audio clock and the timers forward together. */
function advance(sec: number) {
  for (let i = 0; i < Math.round(sec / 0.025); i++) {
    ctx.currentTime += 0.025
    vi.advanceTimersByTime(25)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  ctx = new FakeContext()
  t = new Transport(ctx as unknown as AudioContext, new Map([['a1', {} as AudioBuffer]]))
  t.setProject(p)
})

afterEach(() => {
  t.stop()
  vi.useRealTimers()
})

test('play resumes a suspended context', async () => {
  await t.play()
  expect(ctx.resume).toHaveBeenCalledOnce()
  expect(t.isPlaying).toBe(true)
})

test('stop keeps position and stops every source', async () => {
  await t.play()
  advance(1.5)
  t.stop()
  expect(t.positionSec).toBeCloseTo(1.45, 5)
  expect(t.isPlaying).toBe(false)
  expect(ctx.sources).toHaveLength(1)
  expect(ctx.sources[0]!.stop).toHaveBeenCalledOnce()
})

test('playing again continues from where it stopped', async () => {
  await t.play()
  advance(2.05)
  t.stop()
  await t.play()
  expect(ctx.sources[1]!.start.mock.calls[0]![1]).toBeCloseTo(2, 5)
})

test('tempo change while playing keeps the beat', async () => {
  await t.play()
  advance(2.05)
  t.setProject({ ...p, bpm: 60 })
  expect(secToBeats(t.positionSec, 60)).toBeCloseTo(4, 5)
  expect(t.isPlaying).toBe(true)
  expect(ctx.sources[0]!.stop).toHaveBeenCalledOnce()
  expect(ctx.sources).toHaveLength(2)
})

test('tempo change while stopped keeps the beat', () => {
  t.seek(2)
  t.setProject({ ...p, bpm: 60 })
  expect(t.positionSec).toBe(4)
})

test('renaming during playback does not interrupt the audio', async () => {
  await t.play()
  advance(1)
  t.setProject({ ...p, name: 'Demo' })
  expect(ctx.sources).toHaveLength(1)
  expect(ctx.sources[0]!.stop).not.toHaveBeenCalled()
})

test('calling play twice does not double the audio', async () => {
  await Promise.all([t.play(), t.play()])
  await t.play()
  expect(ctx.sources).toHaveLength(1)
})

test('stopping while the context is still resuming cancels the play', async () => {
  const playing = t.play()
  t.stop()
  await playing
  expect(t.isPlaying).toBe(false)
  expect(ctx.sources).toHaveLength(0)
})

test('seek clamps below zero, and restarts audio while playing', async () => {
  t.seek(-3)
  expect(t.positionSec).toBe(0)
  await t.play()
  t.seek(10)
  expect(t.positionSec).toBe(10)
  expect(ctx.sources[1]!.start.mock.calls[0]![1]).toBe(10)
})

test('the metronome clicks once per beat, only when on', async () => {
  await t.play()
  advance(1)
  expect(ctx.clickTimes).toEqual([])
  t.stop()
  t.seek(0)
  t.setMetronome(true)
  const startedAt = ctx.currentTime + 0.05
  await t.play()
  advance(2)
  const beats = ctx.clickTimes.map((at) => (at - startedAt) / 0.5)
  beats.forEach((beat, i) => expect(beat).toBeCloseTo(i, 5))
  expect(beats.length).toBeGreaterThanOrEqual(4)
})

test('a busy page does not lose clicks', async () => {
  t.setMetronome(true)
  await t.play()
  advance(0.4)
  // Timers are blocked for 200 ms while the audio clock keeps going, across beat 1 at 0.5 s.
  ctx.currentTime += 0.2
  advance(0.5)
  const beats = ctx.clickTimes.map((at) => Math.round((at - 0.05) / 0.5))
  expect(beats).toEqual([0, 1, 2])
})

test('turning the metronome on mid-play catches the very next beat', async () => {
  await t.play()
  advance(0.5)
  t.setMetronome(true)
  advance(0.1)
  expect(ctx.clickTimes[0]).toBeCloseTo(0.55, 5)
})
