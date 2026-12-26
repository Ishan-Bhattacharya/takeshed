import { clipEndBeat } from '../model/clips'
import { DRUM_SOUNDS, patternBeats, type Instrument } from '../model/notes'
import { isNoteClip, type Clip, type Project, type Track } from '../model/project'
import { beatsToSec, secToBeats } from '../model/time'
import { drumSec } from './drums'
import { without, type Span } from './plan'
import type { Sounds } from './sounds'

/** How long a note takes to disappear when another takes its place. */
export const CUT_SEC = 0.004
const LONGEST_DRUM_SEC = 2
/** Far less than a sample, but more than rounding. */
const SAME_BEAT = 1e-7
export const CLOSED_HAT = DRUM_SOUNDS.findIndex((sound) => sound.name === 'Closed hat')
export const OPEN_HAT = DRUM_SOUNDS.findIndex((sound) => sound.name === 'Open hat')

/** Times are in the song. */
export interface PlannedNote {
  pitch: number
  startSec: number
  /** When it is let go. Drums ring on regardless. */
  endSec: number
  /** When another note silences it, if one does. */
  cutSec: number
  velocity: number
}

export const velocityGain = (velocity: number): number => velocity ** 1.5

const heardSpans = new WeakMap<Clip[], Span[][]>()

/** For each clip, the beats where no later clip covers it. */
function heard(clips: Clip[]): Span[][] {
  let spans = heardSpans.get(clips)
  if (!spans) {
    const whole = clips.filter(isNoteClip).map((clip) => ({ from: clip.startBeat, to: clip.startBeat + clip.lengthBeats }))
    spans = whole.map((span, i) => whole.slice(i + 1).reduce(without, [span]))
    heardSpans.set(clips, spans)
  }
  return spans
}

const releaseSec = (instrument: Instrument) => (instrument.type === 'drums' ? 0 : instrument.releaseSec)

/**
 * Every note that may sound in [fromSec, toSec), in the order they start. That includes notes that began
 * earlier and are still held or fading.
 */
export function planNotes(track: Track, bpm: number, fromSec: number, toSec: number): PlannedNote[] {
  const { instrument } = track
  if (!instrument) return []
  const spans = heard(track.clips)
  const longestFadeBeats = secToBeats(instrument.type === 'drums' ? LONGEST_DRUM_SEC : instrument.releaseSec, bpm)
  const toBeat = secToBeats(toSec, bpm)
  const planned: PlannedNote[] = []
  track.clips.filter(isNoteClip).forEach((clip, i) => {
    const { notes } = clip.pattern
    if (notes.length === 0) return
    const length = patternBeats(clip.pattern)
    const firstBeat = secToBeats(fromSec, bpm) - length - longestFadeBeats
    for (const span of spans[i]!) {
      if (span.from >= toBeat || span.to + length < firstBeat) continue
      // Repeats are counted from where the pattern would start if the clip had not been trimmed.
      const origin = clip.startBeat - clip.offsetBeats
      const first = Math.max(0, Math.floor((Math.max(span.from, firstBeat) - origin) / length))
      const end = Math.min(span.to, toBeat)
      for (let repeat = first; origin + repeat * length < end; repeat++) {
        for (const note of notes) {
          const beat = origin + repeat * length + note.beat
          if (beat < span.from - SAME_BEAT || beat >= end - SAME_BEAT) continue
          planned.push({
            pitch: note.pitch,
            startSec: beatsToSec(beat, bpm),
            endSec: beatsToSec(Math.min(beat + note.lengthBeats, span.to), bpm),
            cutSec: Infinity,
            velocity: note.velocity,
          })
        }
      }
    }
  })
  planned.sort((a, b) => a.startSec - b.startSec)
  if (instrument.type === 'synth') cutRepeats(planned)
  else cutOpenHats(planned)
  return planned.filter((note) => {
    const fadedSec =
      instrument.type === 'drums' ? note.startSec + LONGEST_DRUM_SEC : note.endSec + releaseSec(instrument)
    return note.cutSec > note.startSec && Math.min(fadedSec, note.cutSec + CUT_SEC) > fromSec
  })
}

/** Two of the same note at once become one. */
function cutRepeats(notes: PlannedNote[]): void {
  const nextStart = new Map<number, number>()
  for (const note of notes.toReversed()) {
    note.cutSec = nextStart.get(note.pitch) ?? Infinity
    nextStart.set(note.pitch, note.startSec)
  }
}

/** An open and a closed hat struck together both sound. */
function cutOpenHats(notes: PlannedNote[]): void {
  let closedSec = Infinity
  let closedAfterSec = Infinity
  for (const note of notes.toReversed()) {
    if (note.pitch === CLOSED_HAT && note.startSec < closedSec) [closedSec, closedAfterSec] = [note.startSec, closedSec]
    if (note.pitch === OPEN_HAT) note.cutSec = closedSec > note.startSec ? closedSec : closedAfterSec
  }
}

/** What the track's notes add up to in this stretch of the song, or null for silence. */
export function mixNotes(
  track: Track,
  bpm: number,
  sounds: Sounds,
  fromFrame: number,
  frames: number,
  sampleRate: number,
): Float32Array | null {
  const { instrument } = track
  if (!instrument) return null
  const toFrame = (sec: number) => (sec === Infinity ? Infinity : Math.round(sec * sampleRate))
  // A sample more on each side, because note times are rounded.
  const notes = planNotes(track, bpm, (fromFrame - 1) / sampleRate, (fromFrame + frames + 1) / sampleRate)
  if (notes.length === 0) return null
  const out = new Float32Array(frames)
  const cutFrames = Math.round(CUT_SEC * sampleRate)
  for (const { pitch, startSec, endSec, cutSec, velocity } of notes) {
    const start = toFrame(startSec)
    const release = instrument.type === 'drums' ? Infinity : toFrame(endSec)
    const releaseFrames = Math.max(1, Math.round(releaseSec(instrument) * sampleRate))
    const cut = toFrame(cutSec)
    const from = Math.max(fromFrame, start)
    let to = Math.min(fromFrame + frames, release + releaseFrames, cut + cutFrames)
    if (from >= to) continue
    const isDrum = instrument.type === 'drums'
    const samples = isDrum
      ? sounds.drum(instrument.kit, pitch).subarray(from - start)
      : sounds.tone(instrument, pitch, from - start, to - start)
    to = Math.min(to, from + samples.length)
    const gain = velocityGain(velocity)
    for (let i = from; i < to; i++) {
      let value = samples[i - from]! * gain
      if (i > release) value *= (1 - (i - release) / releaseFrames) ** 2
      if (i > cut) value *= 1 - (i - cut) / cutFrames
      out[i - fromFrame]! += value
    }
  }
  return out
}

/** When every note clip has ended, and its last notes have faded. */
export function notesEndSec(project: Project): number {
  const ends = project.tracks.map((track) => {
    const { instrument } = track
    const clipsEndSec = beatsToSec(Math.max(0, ...track.clips.map((clip) => clipEndBeat(clip, project.bpm))), project.bpm)
    if (!instrument) return 0
    const fading = planNotes(track, project.bpm, clipsEndSec, Infinity).map((note) => {
      const fadedSec =
        instrument.type === 'drums'
          ? note.startSec + drumSec(instrument.kit, note.pitch)
          : note.endSec + instrument.releaseSec
      return Math.min(fadedSec, note.cutSec + CUT_SEC)
    })
    return Math.max(clipsEndSec, ...fading)
  })
  return Math.max(0, ...ends)
}
