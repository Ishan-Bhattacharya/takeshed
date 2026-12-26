import { expect, test } from 'vitest'
import { canSplit, clipEndBeat, findClip } from '../../src/model/clips'
import { applyCommand, type Command } from '../../src/model/commands'
import { defaultTrackMix } from '../../src/model/mix'
import { createProject, type AudioClip, type Clip, type Project } from '../../src/model/project'

const clip = { id: 'c1', assetId: 'a1', startBeat: 4, offsetSec: 1, durationSec: 2 }
const other = { ...clip, id: 'c2', startBeat: 20 }
/** 120 BPM, so a beat is half a second. The audio is 4 s long. */
const p: Project = {
  ...createProject(),
  assets: { a1: { id: 'a1', name: 'a', durationSec: 4, channels: 1 } },
  tracks: [
    { id: 't1', name: 'One', color: '#111', mix: defaultTrackMix, instrument: null, clips: [clip, other] },
    { id: 't2', name: 'Two', color: '#222', mix: defaultTrackMix, instrument: null, clips: [{ ...clip, id: 'c3' }] },
  ],
}
const withStart = (startBeat: number): Project => ({
  ...p,
  tracks: [{ ...p.tracks[0]!, clips: [{ ...clip, startBeat }] }],
})
const after = (command: Command, project = p, id = 'c1') =>
  findClip(applyCommand(project, command), id)?.clip as AudioClip | undefined
const parts = (clip: Clip) => {
  const { startBeat, offsetSec, durationSec } = clip as AudioClip
  return [startBeat, offsetSec, durationSec]
}
const trim = (edge: 'start' | 'end', beat: number) => ({ type: 'trimClip', clipId: 'c1', edge, beat }) as const
const ids = (project: Project, track = 0) => project.tracks[track]!.clips.map((c) => c.id)

test('trimming the start keeps the rest of the sound in place', () => {
  expect(parts(after(trim('start', 5))!)).toEqual([5, 1.5, 1.5])
})

test('trimming the start outwards stops at the start of the audio', () => {
  expect(parts(after(trim('start', 0))!)).toEqual([2, 0, 3])
})

test('trimming the start outwards stops at the start of the song', () => {
  expect(parts(after(trim('start', -3), withStart(1))!)).toEqual([0, 0.5, 2.5])
})

test('trimming the end stops at the end of the audio', () => {
  expect(parts(after(trim('end', 7))!)).toEqual([4, 1, 1.5])
  expect(parts(after(trim('end', 20))!)).toEqual([4, 1, 3])
})

test('a clip cannot be trimmed to nothing', () => {
  const fromStart = after(trim('start', 30))!
  expect(fromStart.durationSec).toBeCloseTo(0.05, 9)
  expect(clipEndBeat(fromStart, 120)).toBeCloseTo(8, 9)
  expect(after(trim('end', 0))!.durationSec).toBeCloseTo(0.05, 9)
})

test('trimming uses the current tempo', () => {
  expect(parts(after(trim('start', 5), { ...p, bpm: 60 })!)).toEqual([5, 2, 1])
})

test('trimming puts the clip on top, unless nothing changed', () => {
  expect(ids(applyCommand(p, trim('end', 7)))).toEqual(['c2', 'c1'])
  expect(applyCommand(p, trim('end', 8))).toBe(p)
})

test('splitting gives two clips that join exactly', () => {
  const next = applyCommand(p, { type: 'splitClip', clipId: 'c1', beat: 6, newClipId: 'new' })
  expect(ids(next)).toEqual(['c1', 'new', 'c2'])
  expect(next.tracks[0]!.clips.slice(0, 2).map(parts)).toEqual([
    [4, 1, 1],
    [6, 2, 1],
  ])
})

test('splitting at or outside an edge does nothing', () => {
  for (const beat of [3, 4, 4.05, 7.95, 8, 9]) {
    expect(canSplit(p, 'c1', beat)).toBe(false)
    expect(applyCommand(p, { type: 'splitClip', clipId: 'c1', beat, newClipId: 'new' })).toBe(p)
  }
  expect(canSplit(p, 'c1', 6)).toBe(true)
  expect(canSplit(p, null, 6)).toBe(false)
})

test('moving to another track takes the clip along and puts it on top', () => {
  const next = applyCommand(p, { type: 'moveClip', clipId: 'c1', trackId: 't2', startBeat: 5 })
  expect(ids(next, 0)).toEqual(['c2'])
  expect(ids(next, 1)).toEqual(['c3', 'c1'])
  expect(parts(findClip(next, 'c1')!.clip)).toEqual([5, 1, 2])
})

test('moving within a track puts the clip on top, unless nothing changed', () => {
  expect(ids(applyCommand(p, { type: 'moveClip', clipId: 'c1', trackId: 't1', startBeat: 5 }))).toEqual(['c2', 'c1'])
  expect(applyCommand(p, { type: 'moveClip', clipId: 'c1', trackId: 't1', startBeat: 4 })).toBe(p)
})

test('a clip cannot be moved before the start', () => {
  expect(after({ type: 'moveClip', clipId: 'c1', trackId: 't1', startBeat: -2 })!.startBeat).toBe(0)
})

test('duplicating reuses the audio', () => {
  const next = applyCommand(p, { type: 'duplicateClip', clipId: 'c1', newClipId: 'new', startBeat: 8 })
  expect(ids(next)).toEqual(['c1', 'c2', 'new'])
  expect(findClip(next, 'new')!.clip).toEqual({ ...clip, id: 'new', startBeat: 8 })
})

test('removing a clip keeps its track and its asset', () => {
  const next = applyCommand(p, { type: 'removeClip', clipId: 'c3' })
  expect(ids(next, 1)).toEqual([])
  expect(next.assets.a1).toBeDefined()
})

test('commands for a missing clip or track do nothing', () => {
  const clipId = 'gone'
  const commands: Command[] = [
    { type: 'moveClip', clipId, trackId: 't1', startBeat: 0 },
    { type: 'moveClip', clipId: 'c1', trackId: 'gone', startBeat: 0 },
    { type: 'trimClip', clipId, edge: 'end', beat: 5 },
    { type: 'splitClip', clipId, beat: 6, newClipId: 'new' },
    { type: 'duplicateClip', clipId, newClipId: 'new', startBeat: 0 },
    { type: 'removeClip', clipId },
  ]
  for (const command of commands) expect(applyCommand(p, command)).toBe(p)
})
