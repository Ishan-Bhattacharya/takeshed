import { GRIDS, type Grid } from '../model/snap'

/** Choices that belong to this computer rather than to a project. */
export interface Settings {
  /** Null for the browser's default microphone. */
  inputId: string | null
  /** Measured recording delay, by microphone name. */
  latencySec: Record<string, number>
  snap: Grid
}

const KEY = 'tapeyard-settings'
const DEFAULT_SNAP: Grid = 1

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>
    const snap = GRIDS.find((grid) => grid === saved.snap)
    return { inputId: saved.inputId ?? null, latencySec: { ...saved.latencySec }, snap: snap === undefined ? DEFAULT_SNAP : snap }
  } catch {
    return { inputId: null, latencySec: {}, snap: DEFAULT_SNAP }
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // Storage is full or blocked. The choice still holds until the page closes.
  }
}
