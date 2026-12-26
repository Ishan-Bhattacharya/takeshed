export type Id = string

export interface AudioAsset {
  id: Id
  name: string
  durationSec: number
  channels: number
}

export interface AudioClip {
  id: Id
  assetId: Id
  startBeat: number
  offsetSec: number
  durationSec: number
}

export interface Track {
  id: Id
  name: string
  color: string
  clips: AudioClip[]
}

export interface Project {
  schemaVersion: 1
  id: Id
  name: string
  bpm: number
  beatsPerBar: 4
  tracks: Track[]
  assets: Record<Id, AudioAsset>
}

/** Audio that at least one clip still plays. */
export const usedAssetIds = (project: Project): Set<Id> =>
  new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.assetId)))

export function createProject(name = 'Untitled'): Project {
  return {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    name,
    bpm: 120,
    beatsPerBar: 4,
    tracks: [],
    assets: {},
  }
}
