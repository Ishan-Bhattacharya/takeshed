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

export function planClips(project: Project, fromSec: number): PlannedClip[] {
  return project.tracks.flatMap((track) =>
    track.clips.flatMap((clip) => {
      const startSec = beatsToSec(clip.startBeat, project.bpm)
      const skippedSec = Math.max(0, fromSec - startSec)
      if (skippedSec >= clip.durationSec) return []
      return [
        {
          trackId: track.id,
          assetId: clip.assetId,
          delaySec: Math.max(0, startSec - fromSec),
          offsetSec: clip.offsetSec + skippedSec,
          durationSec: clip.durationSec - skippedSec,
        },
      ]
    }),
  )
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
