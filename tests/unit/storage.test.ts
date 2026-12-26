import 'fake-indexeddb/auto'
import { openDB } from 'idb'
import { expect, test } from 'vitest'
import { defaultTrackMix } from '../../src/model/mix'
import { createProject, type Project } from '../../src/model/project'
import {
  deleteProject,
  listProjects,
  loadLatestProject,
  markLatest,
  saveProject,
  usedAudio,
} from '../../src/storage/projectStore'
import { UnsupportedProjectError } from '../../src/model/upgrade'

const p: Project = {
  ...createProject('Demo'),
  bpm: 93,
  assets: { a1: { id: 'a1', name: 'tone.wav', durationSec: 3, channels: 2 } },
  tracks: [
    {
      id: 't1',
      name: 'tone',
      color: '#c8553d', mix: defaultTrackMix, instrument: null,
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

test('projects are listed latest first', async () => {
  const list = await listProjects()
  expect(list.map(({ name, trackCount }) => [name, trackCount])).toEqual([['Demo', 1], ['Other', 0]])
  expect(list[0]!.savedAt).toBeGreaterThan(list[1]!.savedAt)
})

test('opening a project makes it the latest, and changes nothing in it', async () => {
  const other = (await listProjects())[1]!
  await markLatest(other.id)
  expect((await loadLatestProject())!.name).toBe('Other')
  await markLatest(p.id)
  expect(await loadLatestProject()).toEqual(p)
  await markLatest('missing')
  expect(await loadLatestProject()).toEqual(p)
})

test('audio used by any project counts as used, until that project is deleted', async () => {
  const [track] = p.tracks
  const clip = { id: 'c2', assetId: 'a2', startBeat: 0, offsetSec: 0, durationSec: 1 }
  await saveProject({ ...p, id: 'second', tracks: [{ ...track!, clips: [clip] }] })
  expect(await usedAudio()).toEqual(new Set(['a1', 'a2']))
  await deleteProject('second')
  expect(await usedAudio()).toEqual(new Set(['a1']))
  expect((await listProjects()).map(({ name }) => name)).toEqual(['Demo', 'Other'])
})

test('a newer format is refused, not damaged', async () => {
  const db = await openDB('tapeyard')
  const newer = { id: 'future', savedAt: Date.now() + 60_000, project: { ...p, id: 'future', schemaVersion: 4 } }
  await db.put('projects', newer)
  await expect(loadLatestProject()).rejects.toThrow(UnsupportedProjectError)
  expect(await db.get('projects', 'future')).toEqual(newer)
  db.close()
})

test('with a project that cannot be read, nothing is known to be unused, and it is still listed', async () => {
  expect(await usedAudio()).toBeNull()
  expect((await listProjects()).map(({ id }) => id)).toContain('future')
})
