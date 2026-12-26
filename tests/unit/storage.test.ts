import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { expect, test } from 'vitest'
import { createProject, type Project } from '../../src/model/project'
import { loadLatestProject, saveProject, UnsupportedProjectError } from '../../src/storage/projectStore'

const p: Project = {
  ...createProject('Demo'),
  bpm: 93,
  assets: { a1: { id: 'a1', name: 'tone.wav', durationSec: 3, channels: 2 } },
  tracks: [
    {
      id: 't1',
      name: 'tone',
      color: '#c8553d',
      clips: [{ id: 'c1', assetId: 'a1', startBeat: 4, offsetSec: 0, durationSec: 3 }],
    },
  ],
}

// These run in order against one database.
test('an empty store has no project', async () => {
  expect(await loadLatestProject()).toBeNull()
})

test('a saved project loads back identically', async () => {
  await saveProject(p)
  expect(await loadLatestProject()).toEqual(p)
})

test('the most recently saved project wins', async () => {
  const other = createProject('Other')
  await saveProject(other)
  expect(await loadLatestProject()).toEqual(other)
  await saveProject(p)
  expect(await loadLatestProject()).toEqual(p)
})

test('a newer format is refused, not damaged', async () => {
  const db = await openDB('tapeyard')
  const newer = { id: 'future', savedAt: Date.now() + 60_000, project: { ...p, id: 'future', schemaVersion: 2 } }
  await db.put('projects', newer)
  await expect(loadLatestProject()).rejects.toThrow(UnsupportedProjectError)
  expect(await db.get('projects', 'future')).toEqual(newer)
  db.close()
})
