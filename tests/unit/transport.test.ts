import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Transport } from '../../src/engine/transport'
import { applyCommand } from '../../src/model/commands'
import { defaultTrackMix } from '../../src/model/mix'
import { defaultInstrument, type NoteClip } from '../../src/model/notes'
import { createProject, createTrack, type Project } from '../../src/model/project'
import { secToBeats } from '../../src/model/time'
import { FakeContext, readRamp } from './fakeAudio'

const p: Project = {
  ...createProject(),
  assets: { a1: { id: 'a1', name: 'tone.wav', durationSec: 60, channels: 1 } },
  tracks: [
    {
      id: 't1',
      name: 'tone',
      color: '#c8553d', mix: defaultTrackMix, instrument: null,
      clips: [{ id: 'c1', assetId: 'a1', startBeat: 0, offsetSec: 0, durationSec: 60 }],
    },
  ],
}

let ctx: FakeContext
let t: Transport
const onDropout = vi.fn()
const trackOut = {} as AudioNode
const mixer = { setProject: vi.fn(), input: () => trackOut }

/** Moves the audio clock and the timers forward together. */
async function advance(sec: number) {
  for (let i = 0; i < Math.round(sec / 0.025); i++) {
    ctx.currentTime += 0.025
    await vi.advanceTimersByTimeAsync(25)
  }
}

/** Blocks scheduled and not silenced. */
const live = () => ctx.sources.filter((s) => !s.stopped)
/** True when some part of the file is scheduled twice. */
const doubled = () => new Set(live().map((s) => s.first)).size !== live().length
/** Where in the file the earliest live block starts, in seconds. */
const liveFrom = () => (Math.min(...live().map((s) => s.first)) * 1e6) / 48_000

beforeEach(() => {
  vi.useFakeTimers()
  ctx = new FakeContext()
  mixer.setProject.mockClear()
  t = new Transport(ctx as unknown as AudioContext, mixer, readRamp, onDropout)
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
  await advance(1.5)
  t.stop()
  expect(t.positionSec).toBeCloseTo(1.45, 5)
  expect(t.isPlaying).toBe(false)
  expect(ctx.sources.length).toBeGreaterThan(0)
  expect(live()).toEqual([])
})

test('playing again continues from where it stopped', async () => {
  await t.play()
  await advance(2.05)
  t.stop()
  await t.play()
  expect(liveFrom()).toBeCloseTo(2, 4)
})

test('tempo change while playing keeps the beat', async () => {
  await t.play()
  await advance(2.05)
  t.setProject({ ...p, bpm: 60 })
  expect(secToBeats(t.positionSec, 60)).toBeCloseTo(4, 5)
  expect(t.isPlaying).toBe(true)
  expect(live()).toEqual([])
  await vi.advanceTimersByTimeAsync(0)
  expect(liveFrom()).toBeCloseTo(4, 4)
})

test('tempo change while stopped keeps the beat', () => {
  t.seek(2)
  t.setProject({ ...p, bpm: 60 })
  expect(t.positionSec).toBe(4)
})

test('renaming during playback does not interrupt the audio', async () => {
  await t.play()
  await advance(1)
  const before = [...ctx.sources]
  t.setProject({ ...p, name: 'Demo' })
  await vi.advanceTimersByTimeAsync(0)
  expect(ctx.sources).toEqual(before)
  expect(live()).toEqual(before)
})

test('calling play twice does not double the audio', async () => {
  await Promise.all([t.play(), t.play()])
  await t.play()
  await vi.advanceTimersByTimeAsync(0)
  expect(live().length).toBeGreaterThan(0)
  expect(doubled()).toBe(false)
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
  await vi.advanceTimersByTimeAsync(0)
  expect(liveFrom()).toBeCloseTo(10, 4)
})

test('the metronome clicks once per beat, only when on', async () => {
  await t.play()
  await advance(1)
  expect(ctx.clickTimes).toEqual([])
  t.stop()
  t.seek(0)
  t.setMetronome(true)
  const startedAt = ctx.currentTime + 0.05
  await t.play()
  await advance(2)
  const beats = ctx.clickTimes.map((at) => (at - startedAt) / 0.5)
  beats.forEach((beat, i) => expect(beat).toBeCloseTo(i, 5))
  expect(beats.length).toBeGreaterThanOrEqual(4)
})

test('a busy page does not lose clicks', async () => {
  t.setMetronome(true)
  await t.play()
  await advance(0.4)
  // Timers are blocked for 200 ms while the audio clock keeps going, across beat 1 at 0.5 s.
  ctx.currentTime += 0.2
  await advance(0.5)
  const beats = ctx.clickTimes.map((at) => Math.round((at - 0.05) / 0.5))
  expect(beats).toEqual([0, 1, 2])
})

test('turning the metronome on mid-play catches the very next beat', async () => {
  await t.play()
  await advance(0.5)
  t.setMetronome(true)
  await advance(0.1)
  expect(ctx.clickTimes[0]).toBeCloseTo(0.55, 5)
})

test('stop during loading plays nothing', async () => {
  const playing = t.play()
  await Promise.resolve()
  await Promise.resolve()
  t.stop()
  await playing
  await advance(0.5)
  expect(t.isPlaying).toBe(false)
  expect(live()).toEqual([])
})

test('a tempo change during loading uses the new tempo, once', async () => {
  t.seek(2)
  const playing = t.play()
  await Promise.resolve()
  t.setProject({ ...p, bpm: 60 })
  await playing
  await vi.advanceTimersByTimeAsync(0)
  expect(live().length).toBeGreaterThan(0)
  expect(doubled()).toBe(false)
  expect(liveFrom()).toBeCloseTo(4, 4)
})

test('count-in: position holds, clicks sound, clips wait', async () => {
  t.seek(2)
  await t.play({ countInBeats: 4 })
  const from = t.startedAtSec
  expect(from).toBeCloseTo(2.05, 5)
  expect(ctx.clickTimes).toEqual([0.05, 0.55, 1.05, 1.55].map((at) => expect.closeTo(at, 5)))
  await advance(1.5)
  expect(t.positionSec).toBe(2)
  // The mixer holds audio back by 6 ms, so it sets off early.
  expect(live()[0]!.startedAt).toBeCloseTo(from - 0.006, 5)
  await advance(1.55)
  expect(t.positionSec).toBeCloseTo(3, 1)
  expect(ctx.clickTimes).toHaveLength(4)
})

test('a silent track is left out of that run only', async () => {
  await t.play({ silentTrackId: p.tracks[0]!.id })
  await vi.advanceTimersByTimeAsync(0)
  expect(live()).toEqual([])
  t.stop()
  await t.play()
  expect(live().length).toBeGreaterThan(0)
})

test('mix changes and empty tracks reach the mixer without restarting playback', async () => {
  await t.play()
  await advance(1)
  const before = [...ctx.sources]
  const track = p.tracks[0]!
  const changed: Project = {
    ...p,
    tracks: [{ ...track, mix: { ...track.mix, volumeDb: -6 } }, createTrack({ id: 'new', name: '', color: '' })],
  }
  t.setProject(changed)
  await vi.advanceTimersByTimeAsync(0)
  expect(mixer.setProject).toHaveBeenLastCalledWith(changed)
  expect(ctx.sources).toEqual(before)
  expect(live()).toEqual(before)
})

test('moving a clip still restarts playback', async () => {
  await t.play()
  await advance(1)
  const track = p.tracks[0]!
  t.setProject({ ...p, tracks: [{ ...track, clips: [{ ...track.clips[0]!, startBeat: 1 }] }] })
  expect(live()).toEqual([])
  await vi.advanceTimersByTimeAsync(0)
  expect(live().length).toBeGreaterThan(0)
})

const drums = createTrack({
  id: 'd',
  name: 'Drums',
  color: '',
  instrument: defaultInstrument('drums'),
  clips: [{ id: 'n1', startBeat: 0, lengthBeats: 64, offsetBeats: 0, pattern: { bars: 1, notes: [{ id: 'k', pitch: 0, beat: 0, lengthBeats: 0.25, velocity: 1 }] } }],
})

test('a note edit while playing does not restart playback', async () => {
  const both = { ...p, tracks: [...p.tracks, drums] }
  t.setProject(both)
  await t.play()
  await advance(1)
  const before = [...ctx.sources]
  const started = t.startedAtSec
  t.setProject(applyCommand(both, { type: 'setPattern', clipId: 'n1', pattern: { bars: 1, notes: [] } }))
  t.setProject(applyCommand(both, { type: 'setInstrument', trackId: 'd', instrument: { type: 'drums', kit: 'deep' } }))
  await advance(0.5)
  expect(t.startedAtSec).toBe(started)
  expect(before.every((source) => !source.stopped)).toBe(true)
})

test('notes start with the song, and stop with it', async () => {
  t.setProject({ ...p, tracks: [drums] })
  await t.play()
  await advance(0.1)
  expect(Math.min(...ctx.sources.map((source) => source.startedAt))).toBeCloseTo(t.startedAtSec - 0.006, 4)
  t.stop()
  expect(live()).toEqual([])
})

test('sounds that take long to compute do not make the first note late', async () => {
  t.setProject({ ...p, tracks: [drums] })
  const { createBuffer } = ctx
  // The clock runs on while the first piece is being made.
  let isFirst = true
  ctx.createBuffer = (...args) => {
    if (isFirst) ctx.currentTime += 0.2
    isFirst = false
    return createBuffer.apply(ctx, args)
  }
  await t.play()
  expect(ctx.sources[0]!.startedAt).toBeGreaterThanOrEqual(ctx.currentTime)
  expect(ctx.sources[0]!.startedAt).toBeCloseTo(t.startedAtSec - 0.006, 4)
  expect(ctx.sources[0]!.offset).toBe(0)
})

test('a hidden page queues notes further ahead', async () => {
  vi.stubGlobal('document', { hidden: true })
  t.setProject({ ...p, tracks: [{ ...drums, clips: drums.clips.map((clip) => ({ ...clip, pattern: { bars: 1, notes: [0, 1, 2, 3].map((beat) => ({ id: `${beat}`, pitch: 4, beat, lengthBeats: 0.25, velocity: 1 })) } }) as NoteClip) }] })
  await t.play()
  await advance(0.1)
  expect(Math.max(...ctx.sources.map((source) => source.startedAt))).toBeGreaterThan(1.3)
  vi.unstubAllGlobals()
})

test('notes missed by a busy page are reported, and silence is not', async () => {
  onDropout.mockClear()
  t.setProject({ ...p, tracks: [drums] })
  await t.play()
  await advance(1)
  expect(onDropout).not.toHaveBeenCalled()
  ctx.currentTime += 1
  await advance(0.1)
  expect(onDropout).toHaveBeenCalled()
  t.stop()

  onDropout.mockClear()
  t.setProject({ ...p, tracks: [{ ...drums, clips: [] }] })
  await t.play()
  ctx.currentTime += 1
  await advance(0.1)
  expect(onDropout).not.toHaveBeenCalled()
})
