import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Id, Project } from '../model/project'
import type { TakeNote } from './takeJournal'

interface TapeyardDB extends DBSchema {
  projects: {
    key: Id
    value: { id: Id; savedAt: number; project: Project }
    indexes: { savedAt: number }
  }
  takes: { key: Id; value: TakeNote }
}

export class UnsupportedProjectError extends Error {
  constructor(version: unknown) {
    super(`This project uses format ${String(version)}, which this version of Tapeyard cannot open.`)
    this.name = 'UnsupportedProjectError'
  }
}

let connection: Promise<IDBPDatabase<TapeyardDB>> | null = null

export function database(): Promise<IDBPDatabase<TapeyardDB>> {
  connection ??= openDB<TapeyardDB>('tapeyard', 2, {
    upgrade(db, from) {
      if (from < 1) db.createObjectStore('projects', { keyPath: 'id' }).createIndex('savedAt', 'savedAt')
      if (from < 2) db.createObjectStore('takes', { keyPath: 'assetId' })
    },
    // The browser closed it, for example when its storage was cleared. The next save opens it again.
    terminated() {
      connection = null
    },
  }).catch((error: unknown) => {
    connection = null
    throw error
  })
  return connection
}

export async function saveProject(project: Project): Promise<void> {
  const tx = (await database()).transaction('projects', 'readwrite')
  const latest = await tx.store.index('savedAt').openCursor(null, 'prev')
  // Always later than the previous save, even within one millisecond or after a clock change.
  const savedAt = Math.max(Date.now(), (latest?.value.savedAt ?? 0) + 1)
  await Promise.all([tx.store.put({ id: project.id, savedAt, project }), tx.done])
}

export async function loadLatestProject(): Promise<Project | null> {
  const cursor = await (await database()).transaction('projects').store.index('savedAt').openCursor(null, 'prev')
  if (!cursor) return null
  const { project } = cursor.value
  if (project.schemaVersion !== 1) {
    throw new UnsupportedProjectError((project as { schemaVersion: unknown }).schemaVersion)
  }
  return project
}
