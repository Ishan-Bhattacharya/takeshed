import { isSameMix } from './mix'
import type { Project, Track } from './project'

const HISTORY_LIMIT = 100
const MERGE_MS = 1000

/** Earlier and later versions of the project. They share everything that did not change, so they cost little memory. */
export interface History {
  readonly past: readonly Project[]
  readonly future: readonly Project[]
  /** The latest edit, if similar ones that follow quickly should join it. */
  readonly last: { mergeKey: string; atMs: number } | null
}

export interface Step {
  history: History
  project: Project
}

export const emptyHistory: History = { past: [], future: [], last: null }

const isSameInstrument = (a: Track, b: Track) =>
  a.instrument === b.instrument || JSON.stringify(a.instrument) === JSON.stringify(b.instrument)

const isSameTrack = (a: Track, b: Track) =>
  a === b || (a.id === b.id && a.name === b.name && a.clips === b.clips && isSameMix(a.mix, b.mix) && isSameInstrument(a, b))

const isSameArrangement = (a: Project, b: Project) =>
  a.bpm === b.bpm &&
  isSameMix(a.master, b.master) &&
  a.tracks.length === b.tracks.length &&
  a.tracks.every((track, i) => isSameTrack(track, b.tracks[i]!))

/** Call after a change. Repeats with the same key, no further apart than mergeMs, count as one step. */
export function record(
  history: History,
  before: Project,
  after: Project,
  atMs: number,
  mergeKey?: string,
  mergeMs = MERGE_MS,
): History {
  if (isSameArrangement(before, after)) return history
  const last = mergeKey === undefined ? null : { mergeKey, atMs }
  const isRepeat = history.last?.mergeKey === mergeKey && atMs - (history.last?.atMs ?? 0) <= mergeMs
  if (last && isRepeat) return { ...history, last }
  return { past: [...history.past, before].slice(-HISTORY_LIMIT), future: [], last }
}

/** Null when there is nothing to undo. */
export function undo({ past, future }: History, current: Project): Step | null {
  const previous = past.at(-1)
  if (!previous) return null
  return {
    history: { past: past.slice(0, -1), future: [current, ...future], last: null },
    // The name's own text field has undo.
    project: { ...previous, name: current.name },
  }
}

/** Null when there is nothing to redo. */
export function redo({ past, future }: History, current: Project): Step | null {
  const [next, ...rest] = future
  if (!next) return null
  return { history: { past: [...past, current], future: rest, last: null }, project: { ...next, name: current.name } }
}
