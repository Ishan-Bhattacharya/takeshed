/** Choices that belong to this computer rather than to a project. */
export interface Settings {
  /** Null for the browser's default microphone. */
  inputId: string | null
  /** Measured recording delay, by microphone name. */
  latencySec: Record<string, number>
}

const KEY = 'tapeyard-settings'

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>
    return { inputId: saved.inputId ?? null, latencySec: { ...saved.latencySec } }
  } catch {
    return { inputId: null, latencySec: {} }
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // Storage is full or blocked. The choice still holds until the page closes.
  }
}
