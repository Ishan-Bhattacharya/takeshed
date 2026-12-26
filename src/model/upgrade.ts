import { defaultMaster, defaultTrackMix } from './mix'
import type { Project, Track } from './project'

export class UnsupportedProjectError extends Error {
  constructor(version: unknown) {
    super(`This project uses format ${String(version)}, which this version of Tapeyard cannot open.`)
    this.name = 'UnsupportedProjectError'
  }
}

/** Version 1 had no mixer. */
type ProjectV1 = Omit<Project, 'schemaVersion' | 'master' | 'tracks'> & {
  schemaVersion: 1
  tracks: Omit<Track, 'mix'>[]
}

/** Brings a saved project up to the current format. */
export function upgradeProject(saved: unknown): Project {
  const project = saved as Project | ProjectV1
  if (project.schemaVersion === 2) return project
  if (project.schemaVersion !== 1) throw new UnsupportedProjectError((saved as { schemaVersion: unknown }).schemaVersion)
  return {
    ...project,
    schemaVersion: 2,
    tracks: project.tracks.map((track) => ({ ...track, mix: defaultTrackMix })),
    master: defaultMaster,
  }
}
