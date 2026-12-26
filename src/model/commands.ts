import type { AudioAsset, Id, Project, Track } from './project'

export const MIN_BPM = 40
export const MAX_BPM = 240

export type Command =
  | { type: 'renameProject'; name: string }
  | { type: 'setTempo'; bpm: number }
  | { type: 'addAudioTrack'; track: Track; asset: AudioAsset }
  | { type: 'removeTrack'; trackId: Id }

export function applyCommand(project: Project, command: Command): Project {
  switch (command.type) {
    case 'renameProject':
      return { ...project, name: command.name }
    case 'setTempo':
      if (!Number.isFinite(command.bpm)) return project
      return { ...project, bpm: Math.min(MAX_BPM, Math.max(MIN_BPM, command.bpm)) }
    case 'addAudioTrack':
      return {
        ...project,
        tracks: [...project.tracks, command.track],
        assets: { ...project.assets, [command.asset.id]: command.asset },
      }
    case 'removeTrack':
      // The asset stays so that a removal can be undone.
      return { ...project, tracks: project.tracks.filter((track) => track.id !== command.trackId) }
  }
}
