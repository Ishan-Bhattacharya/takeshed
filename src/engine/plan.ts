import type { Id, Project } from '../model/project'
import { beatsToSec } from '../model/time'

export interface PlannedClip {
  trackId: Id
  assetId: Id
  delaySec: number
  offsetSec: number
  durationSec: number
}

export interface PlannedClick {
  timeSec: number
  accent: boolean
}

interface Span {
  from: number
  to: number
}

/** What is left of the spans once the cover is taken out. */
const without = (spans: Span[], cover: Span): Span[] =>
  spans
    .flatMap((span) => [
      { from: span.from, to: Math.min(span.to, cover.from) },
      { from: Math.max(span.from, cover.to), to: span.to },
    ])
    .filter((span) => span.to > span.from)

/** What should sound from fromSec on. Where clips on one track overlap, the most recently added one is heard. */
export function planClips(project: Project, fromSec: number): PlannedClip[] {
  return project.tracks.flatMap((track) => {
    const spans = track.clips.map((clip) => {
      const from = beatsToSec(clip.startBeat, project.bpm)
      return { from, to: from + clip.durationSec }
    })
    return track.clips.flatMap((clip, i) => {
      const { from: clipStart, to } = spans[i]!
      const heard = spans.slice(i + 1).reduce(without, [{ from: Math.max(clipStart, fromSec), to }])
      return heard
        .filter((span) => span.to > span.from)
        .map((span) => ({
          trackId: track.id,
          assetId: clip.assetId,
          delaySec: span.from - fromSec,
          offsetSec: clip.offsetSec + span.from - clipStart,
          durationSec: span.to - span.from,
        }))
    })
  })
}

/** Clicks in [fromSec, toSec). Times come from whole beat numbers, so error cannot build up. */
export function planClicks(bpm: number, beatsPerBar: number, fromSec: number, toSec: number): PlannedClick[] {
  const clicks: PlannedClick[] = []
  for (let beat = Math.max(0, Math.floor((fromSec * bpm) / 60)); beatsToSec(beat, bpm) < toSec; beat++) {
    const timeSec = beatsToSec(beat, bpm)
    if (timeSec >= fromSec) clicks.push({ timeSec, accent: beat % beatsPerBar === 0 })
  }
  return clicks
}

export function projectEndSec(project: Project): number {
  const ends = project.tracks.flatMap((track) =>
    track.clips.map((clip) => beatsToSec(clip.startBeat, project.bpm) + clip.durationSec),
  )
  return Math.max(0, ...ends)
}
