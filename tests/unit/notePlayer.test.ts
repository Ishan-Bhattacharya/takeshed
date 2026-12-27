import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LiveNotes } from '../../src/engine/liveNotes'
import { NotePlayer } from '../../src/engine/notePlayer'
import { mixNotes } from '../../src/engine/planNotes'
import { Sounds } from '../../src/engine/sounds'
import { applyCommand } from '../../src/model/commands'
import { defaultInstrument, type Pattern } from '../../src/model/notes'
import { createProject, createTrack, type Project } from '../../src/model/project'
import { FakeContext } from './fakeAudio'

const RATE = 48_000
const held: Pattern = { bars: 1, notes: [{ id: 'n', pitch: 60, beat: 0, lengthBeats: 4, velocity: 1 }] }
const p: Project = {
  ...createProject(),
  tracks: [
    createTrack({
      id: 's',
      name: '',
      color: '',
      instrument: defaultInstrument('synth'),
      clips: [{ id: 'c', startBeat: 0, lengthBeats: 40, offsetBeats: 0, pattern: held }],
    }),
  ],
}
const sounds = new Sounds(RATE)
const out = {} as AudioNode
let ctx: FakeContext
let player: NotePlayer
const joined = () => ctx.sources.flatMap((source) => [...source.samples])

beforeEach(() => {
  ctx = new FakeContext()
  player = new NotePlayer(ctx as unknown as BaseAudioContext, () => out, sounds, () => {})
  player.setProject(p)
})
afterEach(() => vi.useRealTimers())

test('pieces follow each other exactly, from anywhere in the song', () => {
  player.prepare(0.7)
  player.start(1)
  for (; ctx.currentTime < 2; ctx.currentTime += 0.025) player.pump()
  ctx.sources.forEach((source, i) => expect(source.startedAt).toBeCloseTo(1 + i / 10, 9))
  const whole = mixNotes(p.tracks[0]!, 120, sounds, 0.7 * RATE, joined().length, RATE)!
  expect(joined()).toEqual([...whole])
})

test('a late timer skips instead of bunching up', () => {
  player.prepare(0)
  player.start(0)
  const before = ctx.sources.length
  ctx.currentTime = 5
  player.pump()
  const late = ctx.sources.slice(before)
  expect(Math.min(...late.map((source) => source.startedAt))).toBeGreaterThanOrEqual(5)
  expect(late.length).toBeLessThanOrEqual(4)
  expect(late[0]!.samples).toEqual(mixNotes(p.tracks[0]!, 120, sounds, Math.round(late[0]!.startedAt * RATE), RATE / 10, RATE))
})

test('an edit is heard from the next piece, without a jump', () => {
  player.prepare(0)
  player.start(0)
  const before = joined()
  const edited = applyCommand(p, { type: 'setPattern', clipId: 'c', pattern: { bars: 1, notes: [] } })
  player.setProject(edited)
  ctx.currentTime = 0.1
  player.pump()
  const after = joined()
  expect(after.slice(0, before.length)).toEqual(before)
  const steps = after.slice(1).map((value, i) => Math.abs(value - after[i]!))
  const usual = Math.max(...steps.slice(0, before.length - 1))
  expect(Math.max(...steps)).toBeLessThanOrEqual(usual * 1.2)
  // The held note has gone, not stuck.
  expect(after.slice(before.length + 0.005 * RATE).every((value) => value === 0)).toBe(true)
})

test('stopping silences what is queued', () => {
  player.prepare(0)
  player.start(0)
  player.stop()
  expect(ctx.sources.every((source) => source.stopped)).toBe(true)
  player.pump()
  expect(ctx.sources.length).toBe(3)
})

test('a live note sounds until let go, also with the song stopped', async () => {
  vi.useFakeTimers()
  const live = new LiveNotes(ctx as unknown as AudioContext, () => out, sounds)
  live.on(p.tracks[0]!, 60)
  await vi.advanceTimersByTimeAsync(0)
  expect(ctx.state).toBe('running')
  for (; ctx.currentTime < 2; ctx.currentTime += 0.1) await vi.advanceTimersByTimeAsync(100)
  live.off('s', 60)
  const total = joined().length
  // Each piece goes on for 10 ms, blended with the start of the next.
  const blend = 0.01 * RATE
  let from = 0
  for (const source of ctx.sources) {
    expect(source.startedAt).toBeCloseTo(0.01 + from / RATE, 9)
    const to = from + source.samples.length
    expect([...source.samples]).toEqual([...sounds.tone(p.tracks[0]!.instrument as never, 60, from, to)])
    from = to - blend
  }
  expect(from / RATE).toBeGreaterThan(2.3)
  ctx.currentTime = 9
  await vi.advanceTimersByTimeAsync(1000)
  expect(joined().length).toBe(total)
})

test('a live note has no bump where its pieces meet, though computing it takes time', async () => {
  vi.useFakeTimers()
  ctx.state = 'running'
  const slow = new Sounds(RATE)
  const tone = slow.tone.bind(slow)
  slow.tone = (...request) => {
    ctx.currentTime += 0.008
    return tone(...request)
  }
  const live = new LiveNotes(ctx as unknown as AudioContext, () => out, slow)
  const lateBy: number[] = []
  const createSource = ctx.createBufferSource.bind(ctx)
  ctx.createBufferSource = () => {
    const source = createSource()
    const start = source.start
    source.start = function (at, offset) {
      lateBy.push(ctx.currentTime - at)
      start.call(this, at, offset)
    }
    return source
  }
  live.on(p.tracks[0]!, 60)
  for (let i = 0; i < 10; i++) {
    ctx.currentTime += 0.1
    await vi.advanceTimersByTimeAsync(100)
  }
  // The browser starts a late piece now instead, on top of the next one.
  expect(lateBy.length).toBeGreaterThan(2)
  expect(Math.max(...lateBy)).toBeLessThan(0)
  live.off(p.tracks[0]!.id, 60)
})

test('a live note let go before the audio starts stays silent', async () => {
  const live = new LiveNotes(ctx as unknown as AudioContext, () => out, sounds)
  live.on(p.tracks[0]!, 60)
  live.off(p.tracks[0]!.id, 60)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(ctx.sources).toHaveLength(0)
})

test('a drum tapped and let go before the audio starts is still heard, every time', async () => {
  const live = new LiveNotes(ctx as unknown as AudioContext, () => out, sounds)
  const drums = createTrack({ id: 'd', name: '', color: '', instrument: defaultInstrument('drums') })
  for (let hits = 1; hits <= 2; hits++) {
    live.on(drums, 1)
    live.off('d', 1)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(ctx.sources).toHaveLength(hits)
  }
})
