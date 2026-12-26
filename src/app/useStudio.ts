import { useSyncExternalStore } from 'react'
import { createStudio, type Studio, type StudioState } from './studio'

let shared: Studio | null = null

/** One studio per page: it owns the audio output and the project lock. */
export const getStudio = (): Studio => (shared ??= createStudio())

export function useStudio(): { studio: Studio; state: StudioState } {
  const studio = getStudio()
  const state = useSyncExternalStore(studio.subscribe, studio.getState)
  return { studio, state }
}
