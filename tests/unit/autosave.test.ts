import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createProject, type Project } from '../../src/model/project'
import { createAutosave, type SaveStatus } from '../../src/storage/autosave'

const p1 = createProject('one')
const p2 = createProject('two')

let statuses: SaveStatus[]
let save: ReturnType<typeof vi.fn<(p: Project) => Promise<void>>>
let autosave: ReturnType<typeof createAutosave>

beforeEach(() => {
  vi.useFakeTimers()
  statuses = []
  save = vi.fn<(p: Project) => Promise<void>>(async () => {})
  autosave = createAutosave(save, (s) => statuses.push(s))
})
afterEach(() => {
  vi.useRealTimers()
})

test('rapid edits save once, with the last state', async () => {
  autosave.queue(p1)
  autosave.queue(p2)
  await vi.advanceTimersByTimeAsync(500)
  expect(save).toHaveBeenCalledOnce()
  expect(save).toHaveBeenCalledWith(p2)
  expect(statuses.at(-1)).toBe('saved')
})

test('unsaved work is reported as soon as an edit happens', () => {
  autosave.queue(p1)
  expect(statuses).toEqual(['saving'])
})

test('a failed save is reported and the next edit retries', async () => {
  save.mockRejectedValueOnce(new DOMException('', 'QuotaExceededError'))
  autosave.queue(p1)
  await vi.advanceTimersByTimeAsync(500)
  expect(statuses.at(-1)).toBe('failed')
  autosave.queue(p2)
  await vi.advanceTimersByTimeAsync(500)
  expect(statuses.at(-1)).toBe('saved')
})

test('saves never overlap, and "saved" waits for the newest edit', async () => {
  let finishFirst!: () => void
  save.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)))
  autosave.queue(p1)
  await vi.advanceTimersByTimeAsync(500)
  autosave.queue(p2)
  await vi.advanceTimersByTimeAsync(500)
  expect(save).toHaveBeenCalledOnce()
  finishFirst()
  await vi.advanceTimersByTimeAsync(0)
  expect(save).toHaveBeenLastCalledWith(p2)
  expect(statuses.filter((s) => s === 'saved')).toHaveLength(1)
})

test('flush saves immediately, and does nothing when there is nothing to save', async () => {
  await autosave.flush()
  expect(save).not.toHaveBeenCalled()
  autosave.queue(p1)
  await autosave.flush()
  expect(save).toHaveBeenCalledWith(p1)
  await vi.advanceTimersByTimeAsync(500)
  expect(save).toHaveBeenCalledOnce()
})
