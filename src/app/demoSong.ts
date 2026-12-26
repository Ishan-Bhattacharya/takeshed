import { defaultMaster, defaultTrackMix, type TrackMixChange } from '../model/mix'
import { PRESET_RELEASE_SEC, type Instrument, type Note, type NoteClip, type Pattern, type Preset } from '../model/notes'
import { createProject, createTrack, type Project, type Track } from '../model/project'

type Hit = readonly [beat: number, pitch: number, lengthBeats: number, velocity?: number]

const BAR = 4
const [KICK, SNARE, CLAP, HAT, OPEN_HAT, LOW_TOM, HIGH_TOM, RIM] = [0, 1, 2, 3, 4, 5, 6, 7] as const

const pattern = (bars: Pattern['bars'], hits: readonly Hit[]): Pattern => ({
  bars,
  notes: hits.map(
    ([beat, pitch, lengthBeats, velocity = 0.7]): Note => ({ id: crypto.randomUUID(), pitch, beat, lengthBeats, velocity }),
  ),
})

/** A clip from one bar up to another, repeating its pattern. */
const clip = (fromBar: number, toBar: number, bars: Pattern['bars'], hits: readonly Hit[]): NoteClip => ({
  id: crypto.randomUUID(),
  startBeat: fromBar * BAR,
  lengthBeats: (toBar - fromBar) * BAR,
  offsetBeats: 0,
  pattern: pattern(bars, hits),
})

/** The same rhythm on every chord, one chord a bar. */
const perChord = (chords: readonly (readonly number[])[], play: (chord: readonly number[]) => readonly Hit[]): Hit[] =>
  chords.flatMap((chord, bar) => play(chord).map(([beat, ...rest]): Hit => [bar * BAR + beat, ...rest]))

const D_MINOR = [53, 57, 60, 64]
const B_FLAT = [53, 57, 58, 62]
const F_MAJOR = [52, 55, 57, 60]
const C_MAJOR = [52, 55, 57, 62]
const CHORDS = [D_MINOR, B_FLAT, F_MAJOR, C_MAJOR]
const ROOTS = [[38], [34], [41], [36]]

const steps = (sound: number, beats: readonly number[], velocity: number): Hit[] =>
  beats.map((beat) => [beat, sound, 0.25, velocity])

const BEAT: Hit[] = [
  ...steps(KICK, [0, 1.75, 2.5, 4, 4.75, 6.5], 0.8),
  ...steps(SNARE, [1, 3, 5, 7], 0.75),
  ...steps(SNARE, [3.75, 6.25], 0.25),
  ...steps(HAT, [0, 1, 2, 3, 4, 5, 6, 7], 0.6),
  ...steps(HAT, [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5], 0.35),
  ...steps(HAT, [2.25, 5.25], 0.2),
  ...steps(OPEN_HAT, [7.5], 0.45),
]
const FILL: Hit[] = [
  ...steps(KICK, [0, 1.75], 0.8),
  ...steps(SNARE, [1, 2.5], 0.75),
  ...steps(HAT, [0, 0.5, 1, 1.5], 0.45),
  ...steps(HIGH_TOM, [2.75, 3], 0.7),
  ...steps(LOW_TOM, [3.25, 3.5, 3.75], 0.75),
]

const VERSE: Hit[] = [
  [0.5, 69, 0.5], [1, 72, 0.5], [1.5, 74, 1.5, 0.8], [3.5, 72, 0.5],
  [4, 69, 1.5], [6, 65, 0.5], [6.5, 67, 0.5], [7, 69, 1],
  [8.5, 72, 0.5], [9, 69, 0.5], [9.5, 67, 1], [11, 64, 0.5], [11.5, 65, 0.5],
  [12, 67, 2.5, 0.8], [15, 64, 0.5], [15.5, 67, 0.5],
]
const CHORUS: Hit[] = [
  [0, 77, 1, 0.85], [1, 76, 0.5], [1.5, 74, 1], [3, 69, 0.5], [3.5, 72, 0.5],
  [4, 74, 2, 0.8], [6.5, 72, 0.5], [7, 69, 1],
  [8, 72, 0.75], [8.75, 74, 0.75, 0.8], [9.5, 72, 0.5], [10, 69, 1], [11.5, 67, 0.5],
  [12, 69, 3.5, 0.8],
]

const synth = (preset: Preset, brightness: number): Instrument => ({
  type: 'synth',
  preset,
  brightness,
  releaseSec: PRESET_RELEASE_SEC[preset],
})

function track(name: string, color: string, instrument: Instrument, change: TrackMixChange, clips: NoteClip[]): Track {
  const { eq, compressor, echo } = defaultTrackMix
  const mix = {
    ...defaultTrackMix,
    ...change,
    eq: { ...eq, ...change.eq },
    compressor: { ...compressor, ...change.compressor },
    echo: { ...echo, ...change.echo },
  }
  return { ...createTrack({ id: crypto.randomUUID(), name, color, instrument, clips }), mix }
}

/** A short original piece for trying Tapeyard out. Eighteen bars, all played by the built-in instruments. */
export function demoSong(): Project {
  return {
    ...createProject('Night Bus'),
    bpm: 92,
    master: { ...defaultMaster, volumeDb: 0, reverbSec: 2.6 },
    tracks: [
      track('Drums', '#c8553d', { type: 'drums', kit: 'dry' }, {
        volumeDb: -4.5, eq: { highDb: 5 }, compressor: { on: true }, reverb: 0.08,
      }, [
        clip(2, 4, 1, [...steps(HAT, [0, 1, 2, 3], 0.4), ...steps(RIM, [1.5, 3], 0.4)]),
        clip(4, 11, 2, BEAT),
        clip(11, 12, 1, FILL),
        clip(12, 16, 2, [...BEAT, ...steps(CLAP, [3, 7], 0.45)]),
        clip(16, 17, 1, steps(KICK, [0], 0.8)),
      ]),
      track('Bass', '#2f7f79', synth('bass', 0.45), { volumeDb: -6 }, [
        clip(4, 16, 4, perChord(ROOTS, ([root]) => [
          [0, root!, 0.9, 0.8], [1.5, root!, 0.45], [2.5, root! + 7, 0.45, 0.6], [3, root! + 12, 0.4, 0.6], [3.5, root!, 0.4],
        ])),
        clip(16, 18, 2, [[0, 38, 6, 0.75]]),
      ]),
      track('Keys', '#d99a2b', synth('keys', 0.6), { volumeDb: -13, pan: -0.25, reverb: 0.25 }, [
        clip(0, 16, 4, perChord(CHORDS, (chord) => [
          ...chord.map((pitch): Hit => [0, pitch, 1.25, 0.65]),
          ...chord.map((pitch): Hit => [1.5, pitch, 0.4, 0.4]),
          ...chord.map((pitch): Hit => [3, pitch, 0.8, 0.5]),
        ])),
        clip(16, 18, 2, D_MINOR.map((pitch): Hit => [0, pitch, 6, 0.6])),
      ]),
      track('Pad', '#4a5fa5', synth('pad', 0.35), { volumeDb: -15, reverb: 0.5 }, [
        clip(0, 16, 4, perChord(CHORDS, (chord) => chord.slice(1).map((pitch): Hit => [0, pitch, 4, 0.6]))),
        clip(16, 18, 2, D_MINOR.map((pitch): Hit => [0, pitch, 7, 0.6])),
      ]),
      track('Lead', '#a34a78', synth('lead', 0.55), {
        volumeDb: -5, pan: 0.1, echo: { on: true, beats: 0.75, feedback: 0.3, level: 0.25 }, reverb: 0.2,
      }, [clip(8, 12, 4, VERSE), clip(12, 16, 4, CHORUS)]),
      track('Pluck', '#7d8c3a', synth('pluck', 0.7), {
        volumeDb: -6, pan: 0.45, echo: { on: true, beats: 0.75, feedback: 0.45, level: 0.35 }, reverb: 0.2,
      }, [
        clip(4, 8, 4, perChord(CHORDS, (chord) => [0.5, 1.5, 2, 3.5].map((beat, i): Hit => [beat, chord[i]! + 12, 0.25, 0.6]))),
        clip(12, 16, 4, perChord(CHORDS, (chord) =>
          [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((beat, i): Hit => [beat, chord[[0, 1, 2, 3, 2, 1, 3, 2][i]!]! + 12, 0.25, i % 2 ? 0.45 : 0.65]))),
      ]),
    ],
  }
}
