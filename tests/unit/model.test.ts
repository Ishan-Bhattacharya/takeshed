import { expect, test } from 'vitest'
import { applyCommand } from '../../src/model/commands'
import { defaultTrackMix } from '../../src/model/mix'
import { createProject, type Project } from '../../src/model/project'
import { beatsToSec, secToBeats } from '../../src/model/time'

const p = createProject()
const withClip: Project = applyCommand(p, {
  type: 'addAudioTrack',
  asset: { id: 'a1', name: 'tone.wav', durationSec: 3, channels: 1 },
  track: {
    id: 't1',
    name: 'tone',
    color: '#c8553d', mix: defaultTrackMix, instrument: null,
    clips: [{ id: 'c1', assetId: 'a1', startBeat: 4, offsetSec: 0, durationSec: 3 }],
  },
})

test('a new project has the documented defaults', () => {
  expect(p).toMatchObject({ schemaVersion: 3, name: 'Untitled', bpm: 120, beatsPerBar: 4, tracks: [], assets: {} })
})

test('beats convert to seconds', () => {
  expect(beatsToSec(4, 120)).toBe(2)
  expect(secToBeats(2, 120)).toBe(4)
})

test('adding a track adds its asset without touching the original', () => {
  expect(withClip.tracks).toHaveLength(1)
  expect(withClip.assets.a1?.name).toBe('tone.wav')
  expect(p.tracks).toHaveLength(0)
})

test('tempo change leaves clips alone', () => {
  const next = applyCommand(withClip, { type: 'setTempo', bpm: 60 })
  expect(next.bpm).toBe(60)
  expect(next.tracks).toEqual(withClip.tracks)
  expect(withClip.bpm).toBe(120)
})

test('tempo is clamped', () => {
  expect(applyCommand(p, { type: 'setTempo', bpm: 5 }).bpm).toBe(40)
  expect(applyCommand(p, { type: 'setTempo', bpm: 999 }).bpm).toBe(240)
  expect(applyCommand(p, { type: 'setTempo', bpm: NaN })).toBe(p)
})

test('removing a track keeps its asset', () => {
  const next = applyCommand(withClip, { type: 'removeTrack', trackId: 't1' })
  expect(next.tracks).toHaveLength(0)
  expect(next.assets.a1).toBeDefined()
})

test('renaming changes only the name', () => {
  expect(applyCommand(withClip, { type: 'renameProject', name: 'Demo' })).toEqual({ ...withClip, name: 'Demo' })
})

test('an empty track can be added, then given a clip', () => {
  const track = { id: 't2', name: 'Recording 1', color: '#2f7f79', mix: defaultTrackMix, instrument: null, clips: [] }
  const asset = { id: 'a2', name: 'Recording 1', durationSec: 2, channels: 1 }
  const clip = { id: 'c2', assetId: 'a2', startBeat: 8, offsetSec: 0.5, durationSec: 1.5 }
  const empty = applyCommand(withClip, { type: 'addEmptyTrack', track })
  const next = applyCommand(empty, { type: 'addClip', trackId: 't2', clip, asset })
  expect(next.tracks.map((t) => t.clips.length)).toEqual([1, 1])
  expect(next.tracks[1]!.clips).toEqual([clip])
  expect(next.assets.a2).toEqual(asset)
  expect(empty.tracks[1]!.clips).toEqual([])
  expect(applyCommand(empty, { type: 'addClip', trackId: 'gone', clip, asset })).toBe(empty)
})
