import { HIGHEST, LOWEST, MIN_NOTE_BEATS, patternBeats, type Note, type Pattern } from './notes'

type Ids = ReadonlySet<string>

const change = (pattern: Pattern, ids: Ids, edit: (note: Note) => Note): Pattern => ({
  ...pattern,
  notes: pattern.notes.map((note) => (ids.has(note.id) ? edit(note) : note)),
})

/** Moves notes as a group, which stops when the first of them reaches an edge. */
export function moveNotes(pattern: Pattern, ids: Ids, beats: number, semitones: number): Pattern {
  const moving = pattern.notes.filter((note) => ids.has(note.id))
  if (moving.length === 0) return pattern
  const start = Math.min(...moving.map((note) => note.beat))
  const end = Math.max(...moving.map((note) => note.beat + note.lengthBeats))
  const pitches = moving.map((note) => note.pitch)
  const byBeats = Math.max(-start, Math.min(patternBeats(pattern) - end, beats))
  const bySemitones = Math.max(LOWEST - Math.min(...pitches), Math.min(HIGHEST - Math.max(...pitches), semitones))
  return change(pattern, ids, (note) => ({ ...note, beat: note.beat + byBeats, pitch: note.pitch + bySemitones }))
}

export function resizeNotes(pattern: Pattern, ids: Ids, beats: number, shortest = MIN_NOTE_BEATS): Pattern {
  return change(pattern, ids, (note) => {
    const least = Math.min(shortest, note.lengthBeats)
    const longest = patternBeats(pattern) - note.beat
    return { ...note, lengthBeats: Math.min(longest, Math.max(least, note.lengthBeats + beats)) }
  })
}

interface Place {
  beat: number
  pitch: number
}

export function notesInBox(pattern: Pattern, a: Place, b: Place): string[] {
  const [from, to] = [Math.min(a.beat, b.beat), Math.max(a.beat, b.beat)]
  const [low, high] = [Math.min(a.pitch, b.pitch), Math.max(a.pitch, b.pitch)]
  return pattern.notes
    .filter((note) => note.pitch >= low && note.pitch <= high && note.beat < to && note.beat + note.lengthBeats > from)
    .map((note) => note.id)
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const LENGTHS = new Map([
  [0.125, 'an eighth of a beat'],
  [0.25, 'a quarter of a beat'],
  [0.5, 'half a beat'],
  [0.75, 'three quarters of a beat'],
  [1, '1 beat'],
])

export const isSharp = (pitch: number): boolean => NAMES[pitch % 12]!.length > 1

/** Middle C is C4. */
export const noteName = (pitch: number): string => `${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`

/** The name and place in words, for screen readers. */
export const spokenPlace = (pitch: number, beat: number): string =>
  `${noteName(pitch).replace('♯', ' sharp ')}, beat ${Number((beat + 1).toFixed(3))}`

export const spokenNote = ({ pitch, beat, lengthBeats }: Note): string =>
  `${spokenPlace(pitch, beat)}, ${LENGTHS.get(lengthBeats) ?? `${Number(lengthBeats.toFixed(3))} beats`}`
