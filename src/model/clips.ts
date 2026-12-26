import { BEATS_PER_BAR, trackKind, wrapBeats, type NoteClip } from './notes'
import { isNoteClip, type AudioClip, type Clip, type Id, type Project, type Track } from './project'
import { beatsToSec, secToBeats } from './time'

export const MIN_CLIP_SEC = 0.05
export const MIN_NOTE_CLIP_BEATS = 0.25

export type ClipCommand =
  | { type: 'moveClip'; clipId: Id; trackId: Id; startBeat: number }
  /** The beat is where the edge should go. It stops at the limits of the audio and the song. */
  | { type: 'trimClip'; clipId: Id; edge: 'start' | 'end'; beat: number }
  /** The right part becomes the new clip. */
  | { type: 'splitClip'; clipId: Id; beat: number; newClipId: Id }
  | { type: 'duplicateClip'; clipId: Id; newClipId: Id; startBeat: number }
  | { type: 'removeClip'; clipId: Id }

export function findClip(project: Project, clipId: Id | null): { track: Track; clip: Clip } | null {
  for (const track of project.tracks) {
    const clip = track.clips.find((item) => item.id === clipId)
    if (clip) return { track, clip }
  }
  return null
}

export const clipLengthBeats = (clip: Clip, bpm: number): number =>
  isNoteClip(clip) ? clip.lengthBeats : secToBeats(clip.durationSec, bpm)

export const clipDurationSec = (clip: Clip, bpm: number): number =>
  isNoteClip(clip) ? beatsToSec(clip.lengthBeats, bpm) : clip.durationSec

export const clipEndBeat = (clip: Clip, bpm: number): number => clip.startBeat + clipLengthBeats(clip, bpm)

/** Where a new clip goes: what is free of the bar around this beat, or the next bar that is all free. */
export function freeBar(track: Track, beat: number, bpm: number): { startBeat: number; lengthBeats: number } {
  const taken = track.clips.map((clip) => [clip.startBeat, clipEndBeat(clip, bpm)] as const)
  let bar = Math.floor(Math.max(0, beat) / BEATS_PER_BAR) * BEATS_PER_BAR
  if (!taken.some(([start, end]) => start <= beat && beat < end)) {
    const startBeat = Math.max(bar, ...taken.map(([, end]) => end).filter((end) => end <= beat))
    const endBeat = Math.min(bar + BEATS_PER_BAR, ...taken.map(([start]) => start).filter((start) => start > beat))
    if (endBeat - startBeat >= MIN_NOTE_CLIP_BEATS) return { startBeat, lengthBeats: endBeat - startBeat }
  }
  do bar += BEATS_PER_BAR
  while (taken.some(([start, end]) => start < bar + BEATS_PER_BAR && bar < end))
  return { startBeat: bar, lengthBeats: BEATS_PER_BAR }
}

export function canSplit(project: Project, clipId: Id | null, beat: number): boolean {
  const clip = findClip(project, clipId)?.clip
  if (!clip) return false
  if (isNoteClip(clip)) {
    const left = beat - clip.startBeat
    return left >= MIN_NOTE_CLIP_BEATS && clip.lengthBeats - left >= MIN_NOTE_CLIP_BEATS
  }
  const leftSec = beatsToSec(beat - clip.startBeat, project.bpm)
  return leftSec >= MIN_CLIP_SEC && clip.durationSec - leftSec >= MIN_CLIP_SEC
}

const editClips = (project: Project, trackId: Id, edit: (clips: Clip[]) => Clip[]): Project => ({
  ...project,
  tracks: project.tracks.map((track) => (track.id === trackId ? { ...track, clips: edit(track.clips) } : track)),
})

const without = (clipId: Id) => (clips: Clip[]) => clips.filter((clip) => clip.id !== clipId)

/** Puts a clip last in its track, which is what makes it the one heard where clips overlap. */
const placeOnTop = (project: Project, fromTrackId: Id, toTrackId: Id, clip: Clip): Project =>
  editClips(editClips(project, fromTrackId, without(clip.id)), toTrackId, (clips) => [...clips, clip])

function trimmedNotes(clip: NoteClip, edge: 'start' | 'end', beat: number): NoteClip {
  const end = clip.startBeat + clip.lengthBeats
  if (edge === 'end') return { ...clip, lengthBeats: Math.max(MIN_NOTE_CLIP_BEATS, beat - clip.startBeat) }
  const startBeat = Math.max(0, Math.min(end - MIN_NOTE_CLIP_BEATS, beat))
  return { ...clip, ...cutStart(clip, startBeat - clip.startBeat) }
}

/** The clip without its first beats, or with more before them. What remains keeps its place. */
const cutStart = (clip: NoteClip, beats: number) => ({
  startBeat: clip.startBeat + beats,
  lengthBeats: clip.lengthBeats - beats,
  offsetBeats: wrapBeats(clip.offsetBeats + beats, clip.pattern),
})

function trimmed(project: Project, clip: AudioClip, edge: 'start' | 'end', beat: number): AudioClip {
  const wantedSec = beatsToSec(beat - clip.startBeat, project.bpm)
  if (edge === 'end') {
    const longest = (project.assets[clip.assetId]?.durationSec ?? Infinity) - clip.offsetSec
    return { ...clip, durationSec: Math.min(longest, Math.max(MIN_CLIP_SEC, wantedSec)) }
  }
  const earliest = -Math.min(clip.offsetSec, beatsToSec(clip.startBeat, project.bpm))
  const cutSec = Math.max(earliest, Math.min(clip.durationSec - MIN_CLIP_SEC, wantedSec))
  return {
    ...clip,
    startBeat: Math.max(0, clip.startBeat + secToBeats(cutSec, project.bpm)),
    offsetSec: clip.offsetSec + cutSec,
    durationSec: clip.durationSec - cutSec,
  }
}

function split(clip: Clip, beat: number, bpm: number): [left: Clip, right: Clip] {
  const leftBeats = beat - clip.startBeat
  if (isNoteClip(clip)) return [{ ...clip, lengthBeats: leftBeats }, { ...clip, ...cutStart(clip, leftBeats) }]
  const leftSec = beatsToSec(leftBeats, bpm)
  const right = {
    ...clip,
    startBeat: beat,
    offsetSec: clip.offsetSec + leftSec,
    durationSec: clip.durationSec - leftSec,
  }
  return [{ ...clip, durationSec: leftSec }, right]
}

export function applyClipCommand(project: Project, command: ClipCommand): Project {
  const found = findClip(project, command.clipId)
  if (!found) return project
  const { track, clip } = found
  switch (command.type) {
    case 'moveClip': {
      const startBeat = Math.max(0, command.startBeat)
      const target = project.tracks.find((item) => item.id === command.trackId)
      if (!target || trackKind(target) !== trackKind(track)) return project
      if (track.id === command.trackId && startBeat === clip.startBeat) return project
      return placeOnTop(project, track.id, command.trackId, { ...clip, startBeat })
    }
    case 'trimClip': {
      const next = isNoteClip(clip)
        ? trimmedNotes(clip, command.edge, command.beat)
        : trimmed(project, clip, command.edge, command.beat)
      const { bpm } = project
      if (next.startBeat === clip.startBeat && clipLengthBeats(next, bpm) === clipLengthBeats(clip, bpm)) return project
      return placeOnTop(project, track.id, track.id, next)
    }
    case 'splitClip': {
      if (!canSplit(project, clip.id, command.beat)) return project
      const parts = split(clip, command.beat, project.bpm)
      const right = { ...parts[1], id: command.newClipId }
      return editClips(project, track.id, (clips) =>
        clips.flatMap((item) => (item === clip ? [parts[0], right] : [item])),
      )
    }
    case 'duplicateClip': {
      const copy = { ...clip, id: command.newClipId, startBeat: Math.max(0, command.startBeat) }
      return editClips(project, track.id, (clips) => [...clips, copy])
    }
    case 'removeClip':
      return editClips(project, track.id, without(clip.id))
  }
}
