import { defaultMaster, defaultTrackMix } from './mix'
import type { Project, Track } from './project'

export class UnsupportedProjectError extends Error {
  constructor(version: unknown) {
    super(`This project uses format ${String(version)}, which this version of Tapeyard cannot open.`)
    this.name = 'UnsupportedProjectError'
  }
}

/** Version 2 had no instruments. */
type ProjectV2 = Omit<Project, 'schemaVersion' | 'tracks'> & {
  schemaVersion: 2
  tracks: Omit<Track, 'instrument'>[]
}

/** Version 1 had no mixer either. */
type ProjectV1 = Omit<ProjectV2, 'schemaVersion' | 'master' | 'tracks'> & {
  schemaVersion: 1
  tracks: Omit<Track, 'mix' | 'instrument'>[]
}

const addMixer = (project: ProjectV1): ProjectV2 => ({
  ...project,
  schemaVersion: 2,
  tracks: project.tracks.map((track) => ({ ...track, mix: defaultTrackMix })),
  master: defaultMaster,
})

const addInstruments = (project: ProjectV2): Project => ({
  ...project,
  schemaVersion: 3,
  tracks: project.tracks.map((track) => ({ ...track, instrument: null })),
})

/** Brings a saved project up to the current format. */
export function upgradeProject(saved: unknown): Project {
  const project = saved as Project | ProjectV2 | ProjectV1
  switch (project.schemaVersion) {
    case 1:
      return addInstruments(addMixer(project))
    case 2:
      return addInstruments(project)
    case 3:
      return project
    default:
      throw new UnsupportedProjectError((saved as { schemaVersion: unknown }).schemaVersion)
  }
}
