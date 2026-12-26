import { defaultMaster, defaultTrackMix, type MasterMix, type TrackMix } from './mix'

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
  /** Where these overlap, the last one is heard. */
  clips: AudioClip[]
  mix: TrackMix
}

export interface Project {
  schemaVersion: 2
  id: Id
  name: string
  bpm: number
  beatsPerBar: 4
  tracks: Track[]
  master: MasterMix
  assets: Record<Id, AudioAsset>
}

/** Audio that at least one clip still plays. */
export const usedAssetIds = (project: Project): Set<Id> =>
  new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.assetId)))

export const createTrack = (fields: { id: Id; name: string; color: string; clips?: AudioClip[] }): Track => ({
  clips: [],
  mix: defaultTrackMix,
  ...fields,
})

export function createProject(name = 'Untitled'): Project {
  return {
    schemaVersion: 2,
    id: crypto.randomUUID(),
    name,
    bpm: 120,
    beatsPerBar: 4,
    tracks: [],
    master: defaultMaster,
    assets: {},
  }
}
