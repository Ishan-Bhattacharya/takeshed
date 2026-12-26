import type { Id } from '../model/project'
import { database } from './projectStore'

/** Enough to put a take back into the project if the browser closes before it is saved. */
export interface TakeNote {
  assetId: Id
  trackId: Id
  name: string
  startBeat: number
  /** Where the performance begins in the recording. Null until the count-in is over. */
  offsetSec: number | null
}

export interface TakeJournal {
  put(note: TakeNote): Promise<void>
  list(): Promise<TakeNote[]>
  remove(assetId: Id): Promise<void>
}

export const takeJournal: TakeJournal = {
  put: async (note) => void (await (await database()).put('takes', note)),
  list: async () => (await database()).getAll('takes'),
  remove: async (assetId) => (await database()).delete('takes', assetId),
}
