import type { Id } from '../model/project'

export interface AssetStore {
  put(id: Id, data: Blob): Promise<void>
  get(id: Id): Promise<Blob | null>
  /** Deletes every stored file whose id is not in the set. */
  keepOnly(ids: ReadonlySet<Id>): Promise<void>
}

/** Keeps the original audio files in the browser's private file system. */
export function createOpfsAssetStore(): AssetStore {
  const directory = async () =>
    (await navigator.storage.getDirectory()).getDirectoryHandle('assets', { create: true })

  return {
    async put(id, data) {
      const file = await (await directory()).getFileHandle(id, { create: true })
      const writable = await file.createWritable()
      try {
        await writable.write(data)
        await writable.close()
      } catch (error) {
        await writable.abort().catch(() => {})
        await (await directory()).removeEntry(id).catch(() => {})
        throw error
      }
    },
    async get(id) {
      try {
        return await (await (await directory()).getFileHandle(id)).getFile()
      } catch (error) {
        if (error instanceof DOMException && error.name === 'NotFoundError') return null
        throw error
      }
    },
    async keepOnly(ids) {
      const folder = await directory()
      const unused: string[] = []
      for await (const name of folder.keys()) if (!ids.has(name)) unused.push(name)
      for (const name of unused) await folder.removeEntry(name)
    },
  }
}
