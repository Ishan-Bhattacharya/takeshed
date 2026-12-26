import type { Id } from '../model/project'

const KEY = 'tapeyard-being-saved'
const LEAST_MS = 10 * 60_000
/** Slower than any disk worth saving to. */
const BYTES_PER_MS = 2000

interface Saving {
  ids: Id[]
  until: number
}

/**
 * A project file is made of the stored audio itself, and the page can't tell when the browser has finished copying it.
 * So audio in a file saved lately has to stay, even if its project is deleted.
 */
export function noteBeingSaved(ids: Iterable<Id>, bytes: number): void {
  const until = Date.now() + LEAST_MS + bytes / BYTES_PER_MS
  try {
    localStorage.setItem(KEY, JSON.stringify([...current(), { ids: [...ids], until }]))
  } catch {
    // Storage is full or blocked. Having the file matters more.
  }
}

export const audioBeingSaved = (): Id[] => current().flatMap(({ ids }) => ids)

function current(): Saving[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Saving[]
    return saved.filter(({ until }) => until > Date.now())
  } catch {
    return []
  }
}
