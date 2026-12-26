import { expect, test } from 'vitest'
import { defaultMaster, defaultTrackMix } from '../../src/model/mix'
import { createTrack, type Project } from '../../src/model/project'
import { NewerFileError, ProjectFileError, readProject } from '../../src/model/readProject'

const project: Project = {
  schemaVersion: 3,
  id: 'p1',
  name: 'Song',
  bpm: 97.5,
  beatsPerBar: 4,
  master: { volumeDb: -3, reverbSec: 3.5 },
  tracks: [
    {
      ...createTrack({ id: 't1', name: 'Guitar', color: '#c8553d' }),
      mix: { ...defaultTrackMix, pan: -0.4, echo: { on: true, beats: 0.75, feedback: 0.2, level: 0.6 } },
      clips: [
        { id: 'c1', assetId: 'a1', startBeat: 1.25, offsetSec: 0.1, durationSec: 3.2 },
        { id: 'c2', assetId: 'a1', startBeat: 9, offsetSec: 0, durationSec: 1 },
      ],
    },
    createTrack({
      id: 't2',
      name: 'Beat',
      color: '#2f7f79',
      instrument: { type: 'drums', kit: 'deep' },
      clips: [
        {
          id: 'c3',
          startBeat: 0,
          lengthBeats: 32,
          offsetBeats: 1,
          pattern: { bars: 2, notes: [{ id: 'n1', pitch: 3, beat: 7.5, lengthBeats: 0.25, velocity: 0.7 }] },
        },
      ],
    }),
    createTrack({
      id: 't3',
      name: 'Bass',
      color: '#2f7f79',
      instrument: { type: 'synth', preset: 'bass', brightness: 0.4, releaseSec: 0.1 },
    }),
  ],
  assets: { a1: { id: 'a1', name: 'riff.wav', durationSec: 3.3, channels: 2 } },
}

/** A copy that can be damaged at will. */
const copy = (): any => JSON.parse(JSON.stringify(project))
/** Ids replaced by the order they are met in, so that two projects can be compared. */
function withoutIds(value: unknown): unknown {
  const ids = new Map<string, string>()
  const known = new Set<string>()
  JSON.stringify(value, (key, item) => ((key === 'id' || key === 'assetId') && known.add(item), item))
  const text = JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  )
  return JSON.parse(text.replace(/"([^"]+)"/g, (all, id) => {
    if (!known.has(id)) return all
    if (!ids.has(id)) ids.set(id, `#${ids.size}`)
    return `"${ids.get(id)}"`
  }))
}

test('a project comes back the same, with every id new', () => {
  const { project: read, assetIds } = readProject(copy())
  expect(withoutIds(read)).toEqual(withoutIds(project))
  expect([...assetIds.keys()]).toEqual(['a1'])
  expect(read.assets[assetIds.get('a1')!]!.name).toBe('riff.wav')
  for (const id of ['p1', 't1', 'c1', 'c3', 'n1', 'a1']) expect(JSON.stringify(read)).not.toContain(`"${id}"`)
})

test('older formats are brought up to date', () => {
  const old = copy()
  old.schemaVersion = 1
  delete old.master
  old.tracks = [old.tracks[0]]
  delete old.tracks[0].mix
  delete old.tracks[0].instrument
  const { project: read } = readProject(old)
  expect(read.schemaVersion).toBe(3)
  expect(read.master).toEqual(defaultMaster)
  expect(read.tracks[0]!.mix).toEqual(defaultTrackMix)
})

test('a newer format is told apart from a damaged one', () => {
  expect(() => readProject({ ...copy(), schemaVersion: 4 })).toThrow(NewerFileError)
})

const damage: Record<string, (p: ReturnType<typeof copy>) => unknown> = {
  nothing: () => null,
  'a list': () => [],
  text: () => 'project',
  'no version': (p) => delete p.schemaVersion,
  'version 0': (p) => (p.schemaVersion = 0),
  'no tempo': (p) => (p.bpm = null),
  'tempo as text': (p) => (p.bpm = '120'),
  'tracks not a list': (p) => (p.tracks = { length: 1 }),
  'an empty track': (p) => (p.tracks[0] = null),
  'an old project with an empty track': (p) => ((p.schemaVersion = 1), (p.tracks = [null])),
  'a colour with code in it': (p) => (p.tracks[0].color = 'red;background:url(//example.com)'),
  'a name that is a number': (p) => (p.tracks[0].name = 5),
  'audio that is not listed': (p) => (p.tracks[0].clips[0].assetId = 'gone'),
  'audio named like a built-in': (p) => (p.tracks[0].clips[0].assetId = 'constructor'),
  'no channels': (p) => (p.assets.a1.channels = 0),
  'a clip before the start': (p) => (p.tracks[0].clips[0].startBeat = -1),
  'a clip out of reach': (p) => (p.tracks[0].clips[0].startBeat = 1e12),
  'a clip without length': (p) => (p.tracks[0].clips[0].durationSec = 0),
  'notes on an audio track': (p) => (p.tracks[0].clips = p.tracks[1].clips),
  'audio on a drum track': (p) => (p.tracks[1].clips = p.tracks[0].clips),
  'an unknown instrument': (p) => (p.tracks[1].instrument.type = 'harp'),
  'an unknown kit': (p) => (p.tracks[1].instrument.kit = 'tin'),
  'an unknown preset': (p) => (p.tracks[2].instrument.preset = 'tuba'),
  'a pattern of 3 bars': (p) => (p.tracks[1].clips[0].pattern.bars = 3),
  'an empty note': (p) => (p.tracks[1].clips[0].pattern.notes = [null]),
  '201 tracks': (p) => (p.tracks = Array(201).fill(p.tracks[2])),
  '10,001 clips': (p) => (p.tracks[0].clips = Array(10_001).fill(p.tracks[0].clips[0])),
  '100,001 notes': (p) => (p.tracks[1].clips[0].pattern.notes = Array(100_001).fill(p.tracks[1].clips[0].pattern.notes[0])),
}
for (const [what, apply] of Object.entries(damage)) {
  test(`refused: ${what}`, () => {
    const data = copy()
    const result = apply(data)
    const isWhole = ['nothing', 'a list', 'text'].includes(what)
    expect(() => readProject(isWhole ? result : data)).toThrow(ProjectFileError)
  })
}

test('values out of range are moved into it, and unknown ones dropped', () => {
  const data = copy()
  data.bpm = 9999
  data.extra = 'x'
  data.name = 'n'.repeat(500)
  data.tracks[0].mix = JSON.parse('{"volumeDb":900,"eq":null,"pan":"left","__proto__":{"muted":true},"compressor":{"ratio":0}}')
  data.tracks[0].clips[0].durationSec = 50
  data.tracks[1].clips[0].pattern.notes[0].pitch = 400
  data.master.reverbSec = 1e9
  const { project: read } = readProject(data)
  expect(read.bpm).toBe(240)
  expect(read).not.toHaveProperty('extra')
  expect(read.name).toHaveLength(200)
  const [track, drums] = read.tracks
  expect(track!.mix).toEqual({ ...defaultTrackMix, volumeDb: 6, compressor: { ...defaultTrackMix.compressor, ratio: 1.5 } })
  expect(Object.getPrototypeOf(track!.mix)).toBe(Object.prototype)
  expect((track!.clips[0] as { durationSec: number }).durationSec).toBeCloseTo(3.2)
  expect((drums!.clips[0] as { pattern: { notes: { pitch: number }[] } }).pattern.notes[0]!.pitch).toBe(7)
  expect(read.master.reverbSec).toBe(5)
})
