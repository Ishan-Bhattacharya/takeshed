import type { Id, Project, Track } from './project'

export const ECHO_BEATS = [0.25, 0.5, 0.75, 1] as const
export type EchoBeats = (typeof ECHO_BEATS)[number]

export interface TrackMix {
  volumeDb: number
  /** -1 is left, 1 is right. */
  pan: number
  muted: boolean
  soloed: boolean
  eq: { lowDb: number; midDb: number; midHz: number; highDb: number }
  compressor: { on: boolean; thresholdDb: number; ratio: number }
  echo: { on: boolean; beats: EchoBeats; feedback: number; level: number }
  /** How much of the track goes to the shared reverb. */
  reverb: number
}

export interface MasterMix {
  volumeDb: number
  reverbSec: number
}

export type TrackMixChange = {
  [K in keyof TrackMix]?: TrackMix[K] extends object ? Partial<TrackMix[K]> : TrackMix[K]
}

export type MixCommand =
  | { type: 'setTrackMix'; trackId: Id; change: TrackMixChange }
  | { type: 'setMaster'; change: Partial<MasterMix> }

/** This volume and below is silence. */
export const OFF_DB = -60

type Range = readonly [min: number, max: number]
const VOLUME: Range = [OFF_DB, 6]
const EQ_DB: Range = [-12, 12]

/** Lowest and highest value of every numeric setting. */
export const TRACK_LIMITS = {
  volumeDb: VOLUME,
  pan: [-1, 1],
  eq: { lowDb: EQ_DB, midDb: EQ_DB, midHz: [200, 5000], highDb: EQ_DB },
  compressor: { thresholdDb: [-60, 0], ratio: [1.5, 20] },
  echo: { feedback: [0, 0.7], level: [0, 1] },
  reverb: [0, 1],
} as const
export const MASTER_LIMITS = { volumeDb: VOLUME, reverbSec: [0.5, 5] } as const

export const defaultTrackMix: TrackMix = {
  volumeDb: 0,
  pan: 0,
  muted: false,
  soloed: false,
  eq: { lowDb: 0, midDb: 0, midHz: 1000, highDb: 0 },
  compressor: { on: false, thresholdDb: -24, ratio: 4 },
  echo: { on: false, beats: 0.5, feedback: 0.35, level: 0.3 },
  reverb: 0,
}
export const defaultMaster: MasterMix = { volumeDb: 0, reverbSec: 2 }

export const dbToGain = (db: number): number => (db <= OFF_DB ? 0 : 10 ** (db / 20))

/** Mute beats solo. With any track soloed, only soloed ones are heard. */
export const isAudible = (project: Project, { mix }: Track): boolean =>
  !mix.muted && (mix.soloed || !project.tracks.some((track) => track.mix.soloed))

/** Settings are plain values in a fixed order. */
export const isSameMix = <T extends TrackMix | MasterMix>(a: T, b: T): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b)

type Limits = { readonly [key: string]: Range | Limits | undefined }

/** Applies the usable parts of a change, moved inside the limits. */
function merge<T extends object>(current: T, change: object, limits: Limits): T {
  const next = { ...current } as Record<string, unknown>
  for (const [key, value] of Object.entries(change)) {
    const old = Object.hasOwn(next, key) ? next[key] : undefined
    if (typeof value !== typeof old || value === null) continue
    const limit = limits[key]
    if (typeof value === 'object') next[key] = merge(old as object, value as object, limit as Limits)
    else if (key === 'beats') next[key] = ECHO_BEATS.find((beats) => beats === value) ?? old
    else if (typeof value !== 'number') next[key] = value
    else if (Number.isFinite(value)) {
      const [min, max] = limit as Range
      next[key] = Math.min(max, Math.max(min, value))
    }
  }
  return next as T
}

/** Settings from outside: the usable parts, with the usual value for the rest. */
export const cleanMix = (mix: object): TrackMix => merge(defaultTrackMix, mix, TRACK_LIMITS)
export const cleanMaster = (master: object): MasterMix => merge(defaultMaster, master, MASTER_LIMITS)

export const isMixCommand = (command: { type: string }): command is MixCommand =>
  command.type === 'setTrackMix' || command.type === 'setMaster'

export function applyMixCommand(project: Project, command: MixCommand): Project {
  if (command.type === 'setMaster') {
    const master = merge(project.master, command.change, MASTER_LIMITS)
    return isSameMix(master, project.master) ? project : { ...project, master }
  }
  const track = project.tracks.find(({ id }) => id === command.trackId)
  if (!track) return project
  const mix = merge(track.mix, command.change, TRACK_LIMITS)
  if (isSameMix(mix, track.mix)) return project
  return { ...project, tracks: project.tracks.map((other) => (other === track ? { ...track, mix } : other)) }
}
