import { expect, test } from 'vitest'
import { moveNotes, noteName, notesInBox, resizeNotes, spokenNote } from '../../src/model/noteEdits'
import type { Note, Pattern } from '../../src/model/notes'

const note = (id: string, pitch: number, beat: number, lengthBeats = 1): Note => ({ id, pitch, beat, lengthBeats, velocity: 0.7 })
const pattern: Pattern = { bars: 1, notes: [note('a', 60, 0), note('b', 64, 1), note('c', 95, 3)] }
const places = ({ notes }: Pattern) => notes.map(({ pitch, beat, lengthBeats }) => [pitch, beat, lengthBeats])

test('notes move together, and stop together at the edges', () => {
  expect(places(moveNotes(pattern, new Set(['a', 'b']), 0.5, -2))).toEqual([[58, 0.5, 1], [62, 1.5, 1], [95, 3, 1]])
  expect(places(moveNotes(pattern, new Set(['a', 'b']), 9, 0))).toEqual([[60, 2, 1], [64, 3, 1], [95, 3, 1]])
  expect(places(moveNotes(pattern, new Set(['b', 'c']), -9, 5))).toEqual([[60, 0, 1], [65, 0, 1], [96, 2, 1]])
  expect(places(moveNotes(pattern, new Set(['a']), 0, -99))[0]).toEqual([24, 0, 1])
  expect(moveNotes(pattern, new Set(), 1, 1)).toBe(pattern)
})

test('notes change length, but never vanish or leave the pattern', () => {
  expect(places(resizeNotes(pattern, new Set(['a', 'c']), 0.5, 0.25))).toEqual([[60, 0, 1.5], [64, 1, 1], [95, 3, 1]])
  expect(places(resizeNotes(pattern, new Set(['a']), -5, 0.25))[0]).toEqual([60, 0, 0.25])
  // One that is shorter than a grid step already is not made longer by shrinking it.
  const short = { ...pattern, notes: [note('a', 60, 0, 0.125)] }
  expect(places(resizeNotes(short, new Set(['a']), -5, 0.25))).toEqual([[60, 0, 0.125]])
})

test('a box catches every note it touches', () => {
  expect(notesInBox(pattern, { beat: 0.9, pitch: 70 }, { beat: 1.1, pitch: 60 })).toEqual(['a', 'b'])
  expect(notesInBox(pattern, { beat: 2.1, pitch: 70 }, { beat: 2.9, pitch: 20 })).toEqual([])
})

test('notes have names', () => {
  expect([24, 60, 61, 96].map(noteName)).toEqual(['C1', 'C4', 'C♯4', 'C7'])
  expect(spokenNote(note('x', 60, 1.5, 0.5))).toBe('C4, beat 2.5, half a beat')
  expect(spokenNote(note('x', 61, 0, 1))).toBe('C sharp 4, beat 1, 1 beat')
  expect(spokenNote(note('x', 60, 0, 2.5))).toBe('C4, beat 1, 2.5 beats')
})
