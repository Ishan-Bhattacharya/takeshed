import { useCallback, useSyncExternalStore } from 'react'

/** The same width as in theme.css. */
export const NARROW = '(max-width: 699px)'
/** Used mostly with a finger. */
export const COARSE = '(pointer: coarse)'

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches)
}
