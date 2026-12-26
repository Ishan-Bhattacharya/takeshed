import { expect, test } from 'vitest'
import { mixNotes, notesEndSec, planNotes } from '../../src/engine/planNotes'
import { Sounds } from '../../src/engine/sounds'
import { defaultInstrument, DRUM_SOUNDS, type Instrument, type Note, type NoteClip } from '../../src/model/notes'
import { createProject, createTrack, type Track } from '../../src/model/project'

const RATE = 48_000
const sounds = new Sounds(RATE)
const note = (beat: number, lengthBeats = 0.5, pitch = 60): Note => ({ id: `${pitch}-${beat}`, pitch, beat, lengthBeats, velocity: 1 })
const clip = (startBeat: number, lengthBeats: number, notes: Note[], offsetBeats = 0): NoteClip => ({
  id: `c${startBeat}-${lengthBeats}`,
  startBeat,
  lengthBeats,
  offsetBeats,
  pattern: { bars: 1, notes },
})
const synth = { ...defaultInstrument('synth'), releaseSec: 0.1 } as Instrument
const drums = defaultInstrument('drums')
const track = (clips: NoteClip[], instrument = synth): Track => createTrack({ id: 't', name: '', color: '', instrument, clips })

/** Starts and ends in beats, at 60 BPM so that a beat is a second. */
const times = (t: Track, from = 0, to = 100) =>
  planNotes(t, 60, from, to).map((n) => [n.startSec, n.endSec].map((sec) => Number(sec.toFixed(4))))

test('a pattern repeats through its clip, and stops at its end', () => {
  expect(times(track([clip(4, 9, [note(0), note(3)])]))).toEqual([
    [4, 4.5],
    [7, 7.5],
    [8, 8.5],
    [11, 11.5],
    [12, 12.5],
  ])
  // A note still held when the clip ends is let go.
  expect(times(track([clip(0, 2, [note(1, 3)])]))).toEqual([[1, 2]])
})

test('a clip trimmed at its start plays from the right place in the pattern', () => {
  expect(times(track([clip(1, 5, [note(0), note(1.5)], 1)]))).toEqual([
    [1.5, 2],
    [4, 4.5],
    [5.5, 6],
  ])
})

test('starting inside a held note plays the rest of it', () => {
  const t = track([clip(0, 8, [note(0, 4)])])
  expect(times(t, 2, 2.1)).toEqual([[0, 4]])
  const whole = mixNotes(t, 60, sounds, 0, 3 * RATE, RATE)!
  expect(mixNotes(t, 60, sounds, 2 * RATE, RATE, RATE)).toEqual(whole.slice(2 * RATE))
  // Its release is heard too, and then nothing.
  expect(times(t, 8.05, 8.2)).toEqual([[4, 8]])
  expect(times(t, 8.11, 8.2)).toEqual([])
})

test('clips on top silence notes underneath', () => {
  const under = clip(0, 4, [note(0), note(1), note(2, 1.5)])
  const cover = clip(1, 1.5, [])
  expect(times(track([under, cover]))).toEqual([[0, 0.5]])
  expect(times(track([cover, under]))).toHaveLength(3)
  expect(times(track([under, clip(3, 1, [])]))).toEqual([
    [0, 0.5],
    [1, 1.5],
    [2, 3],
  ])
})

test('a repeated note cuts the one before it, but other notes ring on', () => {
  const t = track([clip(0, 4, [note(0, 2), note(1, 1), note(0, 2, 64)])])
  expect(planNotes(t, 60, 0, 4).map((n) => [n.pitch, n.cutSec])).toEqual([
    [60, 1],
    [64, Infinity],
    [60, Infinity],
  ])
})

test('two of the same note at once sound as one', () => {
  expect(times(track([clip(0, 4, [note(0), { ...note(0, 1), id: 'twin' }])]))).toEqual([[0, 1]])
})

test('a closed hat cuts an open one, and drums otherwise ring out', () => {
  const pitchOf = (name: string) => DRUM_SOUNDS.find((sound) => sound.name === name)!.pitch
  const [open, closed, kick] = ['Open hat', 'Closed hat', 'Kick'].map(pitchOf) as [number, number, number]
  const t = track([clip(0, 4, [note(0, 0.25, open), note(0, 0.25, kick), note(0.05, 0.25, kick), note(0.1, 0.25, closed)])], drums)
  expect(planNotes(t, 60, 0, 4).map((n) => [n.pitch, n.cutSec])).toEqual([
    [open, 0.1],
    [kick, Infinity],
    [kick, Infinity],
    [closed, Infinity],
  ])
})

test.each([synth, drums])('pieces join without a jump, whatever their length: $type', (instrument) => {
  const pitches = instrument.type === 'drums' ? [0, 3, 4] : [48, 60, 60]
  const notes = [0, 0.3, 0.61, 1.2, 1.7].flatMap((beat, i) => note(beat, 0.37, pitches[i % 3]))
  const t = track([clip(0.13, 1.4, notes), clip(1, 3, notes)], instrument)
  const whole = mixNotes(t, 97, sounds, 0, 2 * RATE, RATE)!
  for (const frames of [RATE / 10, 997]) {
    const joined = new Float32Array(2 * RATE)
    for (let at = 0; at < joined.length; at += frames) {
      const piece = mixNotes(t, 97, sounds, at, Math.min(frames, joined.length - at), RATE)
      if (piece) joined.set(piece, at)
    }
    expect(joined).toEqual(whole)
  }
})

test('silence costs nothing', () => {
  expect(mixNotes(track([clip(4, 4, [note(0)])]), 60, sounds, 0, RATE, RATE)).toBeNull()
  expect(mixNotes(track([]), 60, sounds, 0, RATE, RATE)).toBeNull()
})

test('every note starts within a sample of its place, late in a song too', () => {
  const t = track([clip(0, 1200, [0, 1, 2, 3].map((beat) => note(beat, 0.25, 7)))], drums)
  const hit = sounds.drum('dry', 7)
  const first = hit.findIndex((x) => Math.abs(x) > 0.1)
  for (const beat of [0, 1, 777, 1199]) {
    const at = (beat * 60) / 97 * RATE
    const from = Math.floor(at) - 100
    const piece = mixNotes(t, 97, sounds, Math.max(0, from), 2000, RATE)!
    const heard = Math.max(0, from) + piece.findIndex((x) => Math.abs(x) > 0.1) - first
    expect(Math.abs(heard - at)).toBeLessThanOrEqual(1)
  }
})

test('notes end when the last one has faded', () => {
  const end = (t: Track) => notesEndSec({ ...createProject(), bpm: 60, tracks: [t] })
  expect(end(track([clip(0, 4, [note(3, 1)])]))).toBeCloseTo(4.1, 3)
  expect(end(track([clip(0, 4, [note(0)])]))).toBe(4)
  expect(end(track([clip(0, 4, [note(3.75, 0.25, 4)])], drums))).toBeCloseTo(3.75 + sounds.drum('dry', 4).length / RATE, 3)
  // The hat is cut short.
  expect(end(track([clip(0, 4, [note(3.5, 0.25, 4), note(3.75, 0.25, 3)])], drums))).toBeCloseTo(4, 2)
  expect(end(track([]))).toBe(0)
})
