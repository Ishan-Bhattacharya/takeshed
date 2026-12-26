import { defaultMaster, defaultTrackMix, type MasterMix, type TrackMix } from './mix'
import type { Instrument, NoteClip } from './notes'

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

export type Clip = AudioClip | NoteClip

export const isNoteClip = (clip: Clip): clip is NoteClip => 'pattern' in clip
export const isAudioClip = (clip: Clip): clip is AudioClip => !isNoteClip(clip)

export interface Track {
  id: Id
  name: string
  color: string
  /** Where these overlap, the last one is heard. */
  clips: Clip[]
  mix: TrackMix
  /** Null for a track of recorded or imported audio. */
  instrument: Instrument | null
}

export interface Project {
  schemaVersion: 3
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
  new Set(project.tracks.flatMap((track) => track.clips.filter(isAudioClip).map((clip) => clip.assetId)))

type NewTrack = Pick<Track, 'id' | 'name' | 'color'> & Partial<Pick<Track, 'clips' | 'instrument'>>
export const createTrack = (fields: NewTrack): Track => ({
  clips: [],
  instrument: null,
  mix: defaultTrackMix,
  ...fields,
})

export function createProject(name = 'Untitled'): Project {
  return {
    schemaVersion: 3,
    id: crypto.randomUUID(),
    name,
    bpm: 120,
    beatsPerBar: 4,
    tracks: [],
    master: defaultMaster,
    assets: {},
  }
}
