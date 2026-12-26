import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { usedAssetIds, type Id, type Project } from '../model/project'
import { upgradeProject } from '../model/upgrade'
import type { TakeNote } from './takeJournal'

interface TakeshedDB extends DBSchema {
  projects: {
    key: Id
    value: { id: Id; savedAt: number; project: Project }
    indexes: { savedAt: number }
  }
  takes: { key: Id; value: TakeNote }
}

let connection: Promise<IDBPDatabase<TakeshedDB>> | null = null

/** Everything stored in the browser keeps the app's first name, Tapeyard, because renaming it would lose people's work. */
export function database(): Promise<IDBPDatabase<TakeshedDB>> {
  connection ??= openDB<TakeshedDB>('tapeyard', 2, {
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
  return cursor && upgradeProject(cursor.value.project)
}

export interface ProjectSummary {
  id: Id
  name: string
  savedAt: number
  trackCount: number
}

/** Latest first. Includes any made by a newer version, which can't be opened. */
export async function listProjects(): Promise<ProjectSummary[]> {
  const saved = await (await database()).getAllFromIndex('projects', 'savedAt')
  return saved
    .map(({ id, savedAt, project }) => ({ id, savedAt, name: project.name, trackCount: project.tracks.length }))
    .reverse()
}

export async function loadProject(id: Id): Promise<Project | null> {
  const saved = await (await database()).get('projects', id)
  return saved ? upgradeProject(saved.project) : null
}

/** Makes this the project that opens next. */
export async function markLatest(id: Id): Promise<void> {
  const tx = (await database()).transaction('projects', 'readwrite')
  const saved = await tx.store.get(id)
  const latest = await tx.store.index('savedAt').openCursor(null, 'prev')
  const savedAt = Math.max(Date.now(), (latest?.value.savedAt ?? 0) + 1)
  if (saved) await tx.store.put({ ...saved, savedAt })
  await tx.done
}

/** Also forgets its interrupted takes. Its audio stays until it is found to be unused. */
export async function deleteProject(id: Id): Promise<void> {
  const tx = (await database()).transaction(['projects', 'takes'], 'readwrite')
  const takes = tx.objectStore('takes')
  for (const { assetId, projectId } of await takes.getAll()) if (projectId === id) await takes.delete(assetId)
  await Promise.all([tx.objectStore('projects').delete(id), tx.done])
}

/** Audio that any saved project plays. Null if one of them can't be read, because then nobody knows. */
export async function usedAudio(): Promise<Set<Id> | null> {
  const saved = await (await database()).getAll('projects')
  try {
    return new Set(saved.flatMap(({ project }) => [...usedAssetIds(upgradeProject(project))]))
  } catch {
    return null
  }
}
