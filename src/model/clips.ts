import type { AudioClip, Id, Project, Track } from './project'
import { beatsToSec, secToBeats } from './time'

export const MIN_CLIP_SEC = 0.05

export type ClipCommand =
  | { type: 'moveClip'; clipId: Id; trackId: Id; startBeat: number }
  /** The beat is where the edge should go. It stops at the limits of the audio and the song. */
  | { type: 'trimClip'; clipId: Id; edge: 'start' | 'end'; beat: number }
  /** The right part becomes the new clip. */
  | { type: 'splitClip'; clipId: Id; beat: number; newClipId: Id }
  | { type: 'duplicateClip'; clipId: Id; newClipId: Id; startBeat: number }
  | { type: 'removeClip'; clipId: Id }

export function findClip(project: Project, clipId: Id | null): { track: Track; clip: AudioClip } | null {
  for (const track of project.tracks) {
    const clip = track.clips.find((item) => item.id === clipId)
    if (clip) return { track, clip }
  }
  return null
}

export const clipEndBeat = (clip: AudioClip, bpm: number): number => clip.startBeat + secToBeats(clip.durationSec, bpm)

export function canSplit(project: Project, clipId: Id | null, beat: number): boolean {
  const clip = findClip(project, clipId)?.clip
  if (!clip) return false
  const leftSec = beatsToSec(beat - clip.startBeat, project.bpm)
  return leftSec >= MIN_CLIP_SEC && clip.durationSec - leftSec >= MIN_CLIP_SEC
}

const editClips = (project: Project, trackId: Id, edit: (clips: AudioClip[]) => AudioClip[]): Project => ({
  ...project,
  tracks: project.tracks.map((track) => (track.id === trackId ? { ...track, clips: edit(track.clips) } : track)),
})

const without = (clipId: Id) => (clips: AudioClip[]) => clips.filter((clip) => clip.id !== clipId)

/** Puts a clip last in its track, which is what makes it the one heard where clips overlap. */
const placeOnTop = (project: Project, fromTrackId: Id, toTrackId: Id, clip: AudioClip): Project =>
  editClips(editClips(project, fromTrackId, without(clip.id)), toTrackId, (clips) => [...clips, clip])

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

export function applyClipCommand(project: Project, command: ClipCommand): Project {
  const found = findClip(project, command.clipId)
  if (!found) return project
  const { track, clip } = found
  switch (command.type) {
    case 'moveClip': {
      const startBeat = Math.max(0, command.startBeat)
      if (!project.tracks.some((item) => item.id === command.trackId)) return project
      if (track.id === command.trackId && startBeat === clip.startBeat) return project
      return placeOnTop(project, track.id, command.trackId, { ...clip, startBeat })
    }
    case 'trimClip': {
      const next = trimmed(project, clip, command.edge, command.beat)
      if (next.startBeat === clip.startBeat && next.durationSec === clip.durationSec) return project
      return placeOnTop(project, track.id, track.id, next)
    }
    case 'splitClip': {
      if (!canSplit(project, clip.id, command.beat)) return project
      const leftSec = beatsToSec(command.beat - clip.startBeat, project.bpm)
      const left = { ...clip, durationSec: leftSec }
      const right = {
        ...clip,
        id: command.newClipId,
        startBeat: command.beat,
        offsetSec: clip.offsetSec + leftSec,
        durationSec: clip.durationSec - leftSec,
      }
      return editClips(project, track.id, (clips) => clips.flatMap((item) => (item === clip ? [left, right] : [item])))
    }
    case 'duplicateClip': {
      const copy = { ...clip, id: command.newClipId, startBeat: Math.max(0, command.startBeat) }
      return editClips(project, track.id, (clips) => [...clips, copy])
    }
    case 'removeClip':
      return editClips(project, track.id, without(clip.id))
  }
}
