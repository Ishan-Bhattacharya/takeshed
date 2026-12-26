import { clipDurationSec } from '../model/clips'
import { isAudioClip, type Id, type Project } from '../model/project'
import { beatsToSec } from '../model/time'

/** About half a sample. */
const SAME_TIME_SEC = 1e-5

export interface PlannedClip {
  trackId: Id
  assetId: Id
  delaySec: number
  offsetSec: number
  durationSec: number
  /** Whether the piece begins, or ends, partway through its audio, which would click without a short fade. */
  fadeIn: boolean
  fadeOut: boolean
}

export interface PlannedClick {
  timeSec: number
  accent: boolean
}

export interface Span {
  from: number
  to: number
}

/** Rounding can leave a sliver between touching clips, which must not let the clip underneath through. */
const isAudible = (span: Span) => span.to - span.from > SAME_TIME_SEC

/** What is left of the spans once the cover is taken out. */
export const without = (spans: Span[], cover: Span): Span[] =>
  spans
    .flatMap((span) => [
      { from: span.from, to: Math.min(span.to, cover.from) },
      { from: Math.max(span.from, cover.to), to: span.to },
    ])
    .filter(isAudible)

interface Piece extends Span {
  assetId: Id
  offsetSec: number
}

const isSameTime = (a: number, b: number) => Math.abs(a - b) < SAME_TIME_SEC

/** Joins pieces that carry on where the last one stopped, so that an unmoved split sounds as if it had not been split. */
function join(pieces: Piece[]): Piece[] {
  const joined: Piece[] = []
  for (const piece of pieces.toSorted((a, b) => a.from - b.from)) {
    const last = joined.at(-1)
    const carriesOn =
      last?.assetId === piece.assetId &&
      isSameTime(last.to, piece.from) &&
      isSameTime(last.offsetSec + last.to - last.from, piece.offsetSec)
    if (carriesOn) joined[joined.length - 1] = { ...last, to: piece.to }
    else joined.push(piece)
  }
  return joined
}

/** What should sound from fromSec on. Where clips on one track overlap, the last one in the list is heard. */
export function planClips(project: Project, fromSec: number): PlannedClip[] {
  return project.tracks.flatMap((track) => {
    const clips = track.clips.filter(isAudioClip)
    const spans = clips.map((clip) => {
      const from = beatsToSec(clip.startBeat, project.bpm)
      return { from, to: from + clip.durationSec }
    })
    const pieces = clips.flatMap((clip, i) => {
      const { from: clipStart, to } = spans[i]!
      const heard = spans.slice(i + 1).reduce(without, [{ from: Math.max(clipStart, fromSec), to }])
      return heard
        .filter(isAudible)
        .map((span) => ({ ...span, assetId: clip.assetId, offsetSec: clip.offsetSec + span.from - clipStart }))
    })
    return join(pieces).map(({ from, to, assetId, offsetSec }) => {
      const durationSec = to - from
      const assetSec = project.assets[assetId]?.durationSec
      return {
        trackId: track.id,
        assetId,
        delaySec: from - fromSec,
        offsetSec,
        durationSec,
        fadeIn: assetSec !== undefined && offsetSec > SAME_TIME_SEC,
        fadeOut: assetSec !== undefined && offsetSec + durationSec < assetSec - SAME_TIME_SEC,
      }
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
    track.clips.map((clip) => beatsToSec(clip.startBeat, project.bpm) + clipDurationSec(clip, project.bpm)),
  )
  return Math.max(0, ...ends)
}
