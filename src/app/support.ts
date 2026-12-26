import type { PcmStore } from '../storage/pcmStore'

const STORE_WAIT_MS = 5000

/** Whether the browser has everything the app can't do without. */
export function canRun(): boolean {
  return (
    'AudioWorkletNode' in window &&
    'locks' in navigator &&
    typeof navigator.storage?.getDirectory === 'function' &&
    'showModal' in HTMLDialogElement.prototype
  )
}

/** Whether files can really be kept. Some browsers offer the means, then refuse, as in a private window. */
export async function canKeepFiles(store: PcmStore): Promise<boolean> {
  try {
    await navigator.storage.getDirectory()
    const tooLong = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), STORE_WAIT_MS))
    return await Promise.race([store.hasRoomFor(0), tooLong])
  } catch {
    return false
  }
}
