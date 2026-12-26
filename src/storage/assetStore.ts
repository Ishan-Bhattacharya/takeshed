import type { Id } from '../model/project'

/**
 * Original files kept by the first version, which decoded them on every open. They are converted to stored
 * samples when their project opens; nothing new is written here.
 */
export interface AssetStore {
  get(id: Id): Promise<Blob | null>
  /** Deletes every stored file whose id is not in the set. */
  keepOnly(ids: ReadonlySet<Id>): Promise<void>
  remove(ids: ReadonlySet<Id>): Promise<void>
}

export function createOpfsAssetStore(): AssetStore {
  const directory = async () =>
    (await navigator.storage.getDirectory()).getDirectoryHandle('assets', { create: true })

  async function removeWhere(isUnwanted: (id: Id) => boolean): Promise<void> {
    const folder = await directory()
    const unwanted: string[] = []
    for await (const name of folder.keys()) if (isUnwanted(name)) unwanted.push(name)
    for (const name of unwanted) await folder.removeEntry(name)
  }

  return {
    async get(id) {
      try {
        return await (await (await directory()).getFileHandle(id)).getFile()
      } catch (error) {
        if (error instanceof DOMException && error.name === 'NotFoundError') return null
        throw error
      }
    },
    keepOnly: (ids) => removeWhere((id) => !ids.has(id)),
    remove: (ids) => removeWhere((id) => ids.has(id)),
  }
}
