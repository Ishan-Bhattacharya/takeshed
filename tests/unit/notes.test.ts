import { expect, test } from 'vitest'
import { canSplit, clipEndBeat, clipLengthBeats, findClip, freeBar } from '../../src/model/clips'
import { applyCommand, type Command } from '../../src/model/commands'
import { emptyHistory, record, undo } from '../../src/model/history'
import { ACCENT, defaultInstrument, NORMAL, toggleStep, type Note, type NoteClip, type Pattern } from '../../src/model/notes'
import { createProject, createTrack, type Project } from '../../src/model/project'

const note = (fields: Partial<Note> = {}): Note => ({ id: 'n', pitch: 60, beat: 0, lengthBeats: 1, velocity: 0.7, ...fields })
const pattern: Pattern = { bars: 1, notes: [note()] }
const clip: NoteClip = { id: 'c1', startBeat: 4, lengthBeats: 8, offsetBeats: 0, pattern }
const p: Project = {
  ...createProject(),
  tracks: [
    createTrack({ id: 's', name: 'Synth', color: '', instrument: defaultInstrument('synth'), clips: [clip] }),
    createTrack({ id: 'd', name: 'Drums', color: '', instrument: defaultInstrument('drums') }),
    createTrack({ id: 'a', name: 'Audio', color: '' }),
    createTrack({ id: 's2', name: 'Synth 2', color: '', instrument: defaultInstrument('synth') }),
  ],
}
const get = (project: Project, id = 'c1') => findClip(project, id)!.clip as NoteClip
const parts = ({ startBeat, lengthBeats, offsetBeats }: NoteClip) => [startBeat, lengthBeats, offsetBeats]
const run = (command: Command, project = p) => applyCommand(project, command)
const setNotes = (notes: Note[], bars: Pattern['bars'] = 1, project = p) =>
  run({ type: 'setPattern', clipId: 'c1', pattern: { bars, notes } }, project)

test('a note clip trims in beats, and can be stretched past its pattern', () => {
  const trim = (edge: 'start' | 'end', beat: number) => parts(get(run({ type: 'trimClip', clipId: 'c1', edge, beat })))
  expect(trim('end', 100)).toEqual([4, 96, 0])
  expect(trim('end', 0)).toEqual([4, 0.25, 0])
  expect(trim('start', 5)).toEqual([5, 7, 1])
  // Its pattern repeats backwards too.
  expect(trim('start', 1)).toEqual([1, 11, 1])
  expect(trim('start', -5)).toEqual([0, 12, 0])
  expect(trim('start', 50)).toEqual([11.75, 0.25, 3.75])
})

test('splitting a repeating clip carries on at the right place in the pattern', () => {
  const next = run({ type: 'splitClip', clipId: 'c1', beat: 9.5, newClipId: 'new' })
  expect(parts(get(next))).toEqual([4, 5.5, 0])
  expect(parts(get(next, 'new'))).toEqual([9.5, 2.5, 1.5])
  expect(canSplit(p, 'c1', 4.2)).toBe(false)
})

test('a duplicate is independent of the original', () => {
  const copied = run({ type: 'duplicateClip', clipId: 'c1', newClipId: 'new', startBeat: 12 })
  const next = setNotes([], 1, copied)
  expect(get(next).pattern.notes).toEqual([])
  expect(get(next, 'new').pattern.notes).toHaveLength(1)
})

test('a clip cannot move to another kind of track', () => {
  const move = (trackId: string) => run({ type: 'moveClip', clipId: 'c1', trackId, startBeat: 0 })
  expect(move('d')).toBe(p)
  expect(move('a')).toBe(p)
  expect(findClip(move('s2'), 'c1')!.track.id).toBe('s2')
})

test('a note clip can be added only to an instrument track', () => {
  const add = (trackId: string) => run({ type: 'addNoteClip', trackId, clip: { ...clip, id: 'new', startBeat: -3 } })
  expect(add('a')).toBe(p)
  expect(get(add('d'), 'new').startBeat).toBe(0)
})

test('notes stay inside their pattern, and nonsense is ignored', () => {
  const notes = [
    note({ id: '1', beat: 3.5, lengthBeats: 4 }),
    note({ id: '2', beat: -1, pitch: 200, velocity: 9 }),
    note({ id: '3', lengthBeats: 0 }),
    note({ id: '4', beat: 4 }),
    note({ id: '5', beat: NaN }),
    note({ id: '6', beat: 3.99 }),
  ]
  expect(get(setNotes(notes)).pattern.notes).toEqual([
    note({ id: '1', beat: 3.5, lengthBeats: 0.5 }),
    note({ id: '2', beat: 0, pitch: 96, velocity: 1 }),
    note({ id: '3', lengthBeats: 1 / 16 }),
    note({ id: '6', beat: 4 - 1 / 16, lengthBeats: 1 / 16 }),
  ])
  expect(setNotes([note()])).toBe(p)
})

test('a shorter pattern drops later notes, and undo restores them', () => {
  const long = setNotes([note(), note({ id: 'late', beat: 5 })], 2)
  const short = setNotes(get(long).pattern.notes, 1, long)
  expect(get(short).pattern.notes.map((n) => n.id)).toEqual(['n'])
  const step = undo(record(emptyHistory, long, short, 0), short)!
  expect(get(step.project).pattern.notes).toHaveLength(2)
})

test('steps switch on, accent and off', () => {
  const empty: Pattern = { bars: 1, notes: [] }
  const on = toggleStep(empty, 2, 5, NORMAL)
  expect(on.notes).toMatchObject([{ pitch: 2, beat: 1.25, lengthBeats: 0.25, velocity: NORMAL }])
  expect(toggleStep(on, 2, 5, ACCENT).notes).toMatchObject([{ id: on.notes[0]!.id, velocity: ACCENT }])
  expect(toggleStep(on, 2, 5, NORMAL)).toBe(on)
  expect(toggleStep(on, 2, 5, null).notes).toEqual([])
  expect(toggleStep(empty, 2, 5, null)).toBe(empty)
})

test('a tempo change keeps beats', () => {
  const slow = run({ type: 'setTempo', bpm: 60 })
  expect(get(slow)).toBe(clip)
  expect(clipLengthBeats(clip, 60)).toBe(8)
  expect(clipEndBeat(clip, 60)).toBe(12)
})

test('sound settings are clamped, are a step, and cannot change the kind of track', () => {
  const synth = p.tracks[0]!.instrument!
  const set = (instrument: object) =>
    run({ type: 'setInstrument', trackId: 's', instrument: { ...synth, ...instrument } as typeof synth })
  expect(set({ brightness: 5, releaseSec: 0 }).tracks[0]!.instrument).toMatchObject({ brightness: 1, releaseSec: 0.02 })
  expect(set({ brightness: NaN })).toBe(p)
  expect(set({ preset: 'tuba' })).toBe(p)
  expect(run({ type: 'setInstrument', trackId: 's', instrument: defaultInstrument('drums') })).toBe(p)
  expect(record(emptyHistory, p, set({ preset: 'pad' }), 0).past).toEqual([p])
})

test('a longer pattern lengthens a clip that was one pattern long, and no other', () => {
  const short = run({ type: 'trimClip', clipId: 'c1', edge: 'end', beat: 8 })
  expect(parts(get(setNotes([note()], 4, short)))).toEqual([4, 16, 0])
  expect(parts(get(setNotes([note()], 4)))).toEqual([4, 8, 0])
  expect(parts(get(setNotes([note()], 1, setNotes([note()], 2, short))))).toEqual([4, 8, 0])
})

test('a longer pattern lengthens its clip only as far as the next clip', () => {
  const short = run({ type: 'trimClip', clipId: 'c1', edge: 'end', beat: 8 })
  const nextAt = (startBeat: number) =>
    run({ type: 'addNoteClip', trackId: 's', clip: { ...get(short), id: 'c2', startBeat } as NoteClip }, short)
  expect(parts(get(setNotes([note()], 4, nextAt(8))))).toEqual([4, 4, 0])
  expect(parts(get(setNotes([note()], 4, nextAt(14))))).toEqual([4, 10, 0])
})

test('a new clip takes the bar asked for, or what is free of it, or the next free one', () => {
  const [track] = p.tracks
  expect(freeBar(track!, 1.5, 120)).toEqual({ startBeat: 0, lengthBeats: 4 })
  // The clip there lasts from beat 4 to beat 12.
  expect(freeBar(track!, 9, 120)).toEqual({ startBeat: 12, lengthBeats: 4 })
  const moved = run({ type: 'moveClip', clipId: 'c1', trackId: 's', startBeat: 2 }).tracks[0]!
  expect(freeBar(moved, 1, 120)).toEqual({ startBeat: 0, lengthBeats: 2 })
  expect(freeBar(moved, 5, 120)).toEqual({ startBeat: 12, lengthBeats: 4 })
  expect(freeBar(moved, 11, 120)).toEqual({ startBeat: 10, lengthBeats: 2 })
})
