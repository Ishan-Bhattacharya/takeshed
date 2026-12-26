import type { Id } from '../model/project'

export interface AssetStore {
  put(id: Id, data: Blob): Promise<void>
  get(id: Id): Promise<Blob | null>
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
  }
}
