import { expect, test } from 'vitest'
import { applyCommand, type Command } from '../../src/model/commands'
import { dbToGain, defaultMaster, defaultTrackMix, isAudible, type TrackMixChange } from '../../src/model/mix'
import { createProject, createTrack, type Project } from '../../src/model/project'
import { UnsupportedProjectError, upgradeProject } from '../../src/model/upgrade'

const p: Project = {
  ...createProject(),
  tracks: ['a', 'b'].map((id) => createTrack({ id, name: id, color: '#111' })),
}
const set = (project: Project, trackId: string, change: TrackMixChange) =>
  applyCommand(project, { type: 'setTrackMix', trackId, change })

test('settings are clamped, and nonsense is ignored', () => {
  const loud = set(p, 'a', { volumeDb: 20, pan: -3, reverb: 7, compressor: { ratio: 99 }, echo: { feedback: 2 } })
  expect(loud.tracks[0]!.mix).toMatchObject({
    volumeDb: 6,
    pan: -1,
    reverb: 1,
    compressor: { ratio: 20 },
    echo: { feedback: 0.7 },
  })
  expect(loud.tracks[1]).toBe(p.tracks[1])
  const useless: Command[] = [
    { type: 'setTrackMix', trackId: 'a', change: { volumeDb: NaN } },
    { type: 'setTrackMix', trackId: 'a', change: { volumeDb: 0 } },
    { type: 'setTrackMix', trackId: 'a', change: { echo: { beats: 0.3 as 0.25 } } },
    { type: 'setTrackMix', trackId: 'gone', change: { volumeDb: 3 } },
    { type: 'setMaster', change: { reverbSec: Infinity } },
  ]
  for (const command of useless) expect(applyCommand(p, command)).toBe(p)
  expect(applyCommand(p, { type: 'setMaster', change: { reverbSec: 60 } }).master).toEqual({ volumeDb: 0, reverbSec: 5 })
})

test('changing one EQ band keeps the others', () => {
  const next = set(set(p, 'a', { eq: { lowDb: 4 } }), 'a', { eq: { highDb: -2 } })
  expect(next.tracks[0]!.mix.eq).toEqual({ lowDb: 4, midDb: 0, midHz: 1000, highDb: -2 })
  expect(p.tracks[0]!.mix).toEqual(defaultTrackMix)
})

test('mute beats solo, and solo silences the rest', () => {
  const heard = (project: Project) => project.tracks.map((track) => isAudible(project, track))
  expect(heard(p)).toEqual([true, true])
  expect(heard(set(p, 'a', { muted: true }))).toEqual([false, true])
  const solo = set(p, 'a', { soloed: true })
  expect(heard(solo)).toEqual([true, false])
  expect(heard(set(solo, 'a', { muted: true }))).toEqual([false, false])
})

test('-60 dB is silence', () => {
  expect(dbToGain(-60)).toBe(0)
  expect(dbToGain(0)).toBe(1)
  expect(dbToGain(6)).toBeCloseTo(1.995, 3)
})

test('a version 1 project gets neutral settings', () => {
  const { master: _, ...rest } = p
  const old = { ...rest, schemaVersion: 1, name: 'Old', tracks: p.tracks.map(({ mix: _mix, instrument: _none, ...track }) => track) }
  expect(upgradeProject(structuredClone(old))).toEqual({ ...p, name: 'Old', master: defaultMaster })
  expect(upgradeProject(p)).toBe(p)
})

test('a version 2 project gets audio tracks, and is otherwise unchanged', () => {
  const old = { ...p, schemaVersion: 2, tracks: p.tracks.map(({ instrument: _none, ...track }) => track) }
  expect(upgradeProject(structuredClone(old))).toEqual(p)
})

test('a project from a newer version is refused', () => {
  expect(() => upgradeProject({ ...p, schemaVersion: 4 })).toThrow(UnsupportedProjectError)
})
