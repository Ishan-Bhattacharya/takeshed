import { expect, test } from 'vitest'
import { emptyHistory, record, redo, undo, type History } from '../../src/model/history'
import { createProject, createTrack, type Project } from '../../src/model/project'

const start = createProject()
const withBpm = (bpm: number, from = start): Project => ({ ...from, bpm })
const track = createTrack({ id: 't', name: 'T', color: '#111' })

/** Steps through tempos from 120, one record each. */
function steps(bpms: number[], key?: string, gapMs = 5000) {
  let history: History = emptyHistory
  let project = start
  bpms.forEach((bpm, i) => {
    const next = withBpm(bpm, project)
    history = record(history, project, next, i * gapMs, key)
    project = next
  })
  return { history, project }
}

test('undo and redo step through edits', () => {
  let at = steps([130, 140])
  at = undo(at.history, at.project)!
  expect(at.project.bpm).toBe(130)
  at = undo(at.history, at.project)!
  expect(at.project.bpm).toBe(120)
  at = redo(at.history, at.project)!
  at = redo(at.history, at.project)!
  expect(at.project.bpm).toBe(140)
})

test('a new edit clears redo', () => {
  const { history, project } = steps([130])
  const undone = undo(history, project)!
  const next = record(undone.history, undone.project, withBpm(90), 0)
  expect(redo(next, withBpm(90))).toBeNull()
})

test('nothing to undo or redo gives null', () => {
  expect(undo(emptyHistory, start)).toBeNull()
  expect(redo(emptyHistory, start)).toBeNull()
})

test('edits with the same key close together are one step', () => {
  const near = steps([130, 140, 150], 'tempo', 900)
  expect(undo(near.history, near.project)!.project.bpm).toBe(120)
  const later = record(near.history, near.project, withBpm(160), 2900, 'tempo')
  expect(undo(later, withBpm(160))!.project.bpm).toBe(150)
})

test('different keys, and edits without one, stay separate', () => {
  const first = record(emptyHistory, start, withBpm(130), 0, 'a')
  const second = record(first, withBpm(130), withBpm(140), 10, 'b')
  expect(undo(second, withBpm(140))!.project.bpm).toBe(130)
  const plain = steps([130, 140], undefined, 10)
  expect(undo(plain.history, plain.project)!.project.bpm).toBe(130)
})

test('an edit after an undo is a step of its own', () => {
  const { history, project } = steps([130, 140], 'tempo', 5000)
  const undone = undo(history, project)!
  const next = record(undone.history, undone.project, withBpm(150), 5100, 'tempo')
  expect(undo(next, withBpm(150))!.project.bpm).toBe(130)
})

test('undo and redo keep the current project name', () => {
  const { history, project } = steps([130])
  const undone = undo(history, { ...project, name: 'Song' })!
  expect(undone.project.name).toBe('Song')
  expect(redo(undone.history, { ...undone.project, name: 'New' })!.project).toMatchObject({ name: 'New', bpm: 130 })
})

test('a change that leaves the arrangement as it was is not a step', () => {
  const p: Project = { ...start, tracks: [track] }
  expect(record(emptyHistory, p, { ...p, name: 'Song' }, 0)).toBe(emptyHistory)
  expect(record(emptyHistory, p, { ...p, tracks: [track] }, 0)).toBe(emptyHistory)
})

test('only the last 100 steps are kept', () => {
  let at = steps(Array.from({ length: 105 }, (_, i) => i))
  let count = 0
  for (let next = undo(at.history, at.project); next; next = undo(at.history, at.project)) {
    at = next
    count++
  }
  expect(count).toBe(100)
  expect(at.project.bpm).toBe(4)
})

test('mix changes are steps, and settings are compared by value', () => {
  const p: Project = { ...start, tracks: [track] }
  const louder: Project = { ...p, tracks: [{ ...track, mix: { ...track.mix, volumeDb: 3 } }] }
  expect(record(emptyHistory, p, louder, 0).past).toEqual([p])
  expect(record(emptyHistory, p, { ...p, master: { ...p.master, volumeDb: -3 } }, 0).past).toEqual([p])
  expect(record(emptyHistory, louder, structuredCloneMix(louder), 0)).toBe(emptyHistory)
})

const structuredCloneMix = (p: Project): Project => ({
  ...p,
  master: { ...p.master },
  tracks: p.tracks.map((t) => ({ ...t, mix: structuredClone(t.mix) })),
})
