import type { Id, Project, Track } from './project'

export interface Note {
  id: Id
  /** A key number, where 69 is the A above middle C, or for drums the number of a sound. */
  pitch: number
  /** From the start of the pattern. */
  beat: number
  lengthBeats: number
  /** From 0 to 1. */
  velocity: number
}

export const PATTERN_BARS = [1, 2, 4, 8] as const
export interface Pattern {
  bars: (typeof PATTERN_BARS)[number]
  notes: Note[]
}

/** Plays its pattern over and over for as long as it lasts. */
export interface NoteClip {
  id: Id
  startBeat: number
  lengthBeats: number
  /** Where in the pattern the clip begins. */
  offsetBeats: number
  pattern: Pattern
}

export const KITS = ['dry', 'deep', 'crisp'] as const
export const PRESETS = ['bass', 'pluck', 'keys', 'lead', 'pad', 'organ'] as const
export type Kit = (typeof KITS)[number]
export type Preset = (typeof PRESETS)[number]

export interface Drums {
  type: 'drums'
  kit: Kit
}
export interface Synth {
  type: 'synth'
  preset: Preset
  /** From 0 to 1. */
  brightness: number
  releaseSec: number
}
export type Instrument = Drums | Synth

export type NoteCommand =
  | { type: 'addNoteClip'; trackId: Id; clip: NoteClip }
  | { type: 'setPattern'; clipId: Id; pattern: Pattern }
  | { type: 'setInstrument'; trackId: Id; instrument: Instrument }

/** A drum note's pitch is its place in this list. */
export const DRUM_SOUNDS = [
  'Kick',
  'Snare',
  'Clap',
  'Closed hat',
  'Open hat',
  'Low tom',
  'High tom',
  'Rim',
].map((name, pitch) => ({ pitch, name }))

export const BEATS_PER_BAR = 4
export const STEP_BEATS = 0.25
export const MIN_NOTE_BEATS = 1 / 16
/** How hard a note is played, normally and accented. */
export const NORMAL = 0.7
export const ACCENT = 1
/** The synth's range, C1 to C7. */
export const LOWEST = 24
export const HIGHEST = 96
export const SYNTH_LIMITS = { brightness: [0, 1], releaseSec: [0.02, 3] } as const

export const PRESET_RELEASE_SEC: Record<Preset, number> = {
  bass: 0.08,
  pluck: 0.4,
  keys: 0.3,
  lead: 0.12,
  pad: 1.2,
  organ: 0.06,
}

export const defaultInstrument = (type: Instrument['type']): Instrument =>
  type === 'drums'
    ? { type, kit: 'dry' }
    : { type, preset: 'keys', brightness: 0.5, releaseSec: PRESET_RELEASE_SEC.keys }

export const patternBeats = (pattern: Pattern): number => pattern.bars * BEATS_PER_BAR

/** The place in the pattern this far from its start, however often it has repeated. */
export function wrapBeats(beats: number, pattern: Pattern): number {
  const length = patternBeats(pattern)
  return ((beats % length) + length) % length
}

/** Tracks can swap clips only if they are of the same kind. */
export const trackKind = (track: Track): 'audio' | Instrument['type'] => track.instrument?.type ?? 'audio'

const clamp = (value: number, [min, max]: readonly [min: number, max: number]) => Math.min(max, Math.max(min, value))
const isSame = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

/** The usable part of a pattern, with every note inside it. */
export function cleanPattern({ bars, notes }: Pattern, { type }: Instrument): Pattern {
  const length = bars * BEATS_PER_BAR
  const range = type === 'drums' ? ([0, DRUM_SOUNDS.length - 1] as const) : ([LOWEST, HIGHEST] as const)
  return {
    bars,
    notes: notes
      .filter((note) => [note.pitch, note.beat, note.lengthBeats, note.velocity].every(Number.isFinite))
      .filter((note) => note.beat < length)
      .map((note) => {
        const beat = clamp(note.beat, [0, length - MIN_NOTE_BEATS])
        return {
          id: note.id,
          pitch: clamp(Math.round(note.pitch), range),
          beat,
          lengthBeats: clamp(note.lengthBeats, [MIN_NOTE_BEATS, length - beat]),
          velocity: clamp(note.velocity, [0, 1]),
        }
      }),
  }
}

export function cleanInstrument(next: Instrument, current: Instrument): Instrument {
  if (next.type === 'drums') return KITS.includes(next.kit) ? { type: 'drums', kit: next.kit } : current
  if (current.type !== 'synth') return current
  const number = (key: keyof typeof SYNTH_LIMITS) =>
    Number.isFinite(next[key]) ? clamp(next[key], SYNTH_LIMITS[key]) : current[key]
  return {
    type: 'synth',
    preset: PRESETS.includes(next.preset) ? next.preset : current.preset,
    brightness: number('brightness'),
    releaseSec: number('releaseSec'),
  }
}

const replaceTrack = (project: Project, old: Track, track: Track): Project => ({
  ...project,
  tracks: project.tracks.map((other) => (other === old ? track : other)),
})

export const isNoteCommand = (command: { type: string }): command is NoteCommand =>
  command.type === 'addNoteClip' || command.type === 'setPattern' || command.type === 'setInstrument'

export function applyNoteCommand(project: Project, command: NoteCommand): Project {
  if (command.type === 'setPattern') {
    for (const track of project.tracks) {
      const clip = track.clips.find((item) => item.id === command.clipId)
      if (!clip) continue
      if (!('pattern' in clip) || !track.instrument || !PATTERN_BARS.includes(command.pattern.bars)) return project
      const pattern = cleanPattern(command.pattern, track.instrument)
      if (isSame(pattern, clip.pattern)) return project
      // Otherwise bars added to a clip that plays its pattern once would not be heard. It never covers the next clip.
      const isWhole = clip.lengthBeats === patternBeats(clip.pattern)
      const later = track.clips.filter((item) => item !== clip && item.startBeat >= clip.startBeat)
      const freeBeats = Math.min(...later.map(({ startBeat }) => startBeat)) - clip.startBeat
      const lengthBeats = isWhole
        ? Math.max(clip.lengthBeats, Math.min(freeBeats, patternBeats(pattern)))
        : clip.lengthBeats
      const clips = track.clips.map((item) => (item === clip ? { ...clip, pattern, lengthBeats } : item))
      return replaceTrack(project, track, { ...track, clips })
    }
    return project
  }
  const track = project.tracks.find((item) => item.id === command.trackId)
  if (!track?.instrument) return project
  if (command.type === 'addNoteClip') {
    const { clip } = command
    const added = {
      ...clip,
      startBeat: Math.max(0, clip.startBeat),
      pattern: cleanPattern(clip.pattern, track.instrument),
    }
    return replaceTrack(project, track, { ...track, clips: [...track.clips, added] })
  }
  if (command.instrument.type !== track.instrument.type) return project
  const instrument = cleanInstrument(command.instrument, track.instrument)
  return isSame(instrument, track.instrument) ? project : replaceTrack(project, track, { ...track, instrument })
}

export const isStep = (note: Note, pitch: number, step: number): boolean =>
  note.pitch === pitch && Math.floor(note.beat / STEP_BEATS + 1e-6) === step

/** Switches one step of a drum pattern on at the given velocity, or off with null. */
export function toggleStep(pattern: Pattern, pitch: number, step: number, velocity: number | null): Pattern {
  const old = pattern.notes.find((note) => isStep(note, pitch, step))
  if (velocity === null ? !old : old?.velocity === velocity) return pattern
  const others = pattern.notes.filter((note) => !isStep(note, pitch, step))
  if (velocity === null) return { ...pattern, notes: others }
  const id = old?.id ?? crypto.randomUUID()
  return { ...pattern, notes: [...others, { id, pitch, beat: step * STEP_BEATS, lengthBeats: STEP_BEATS, velocity }] }
}
