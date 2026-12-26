import { beforeEach, expect, test, vi } from 'vitest'
import { createRecorder, recoverTakes, takeClip, type RecorderDeps, type RecordingState } from '../../src/app/recording'
import { MicrophoneError, type Microphone } from '../../src/engine/microphone'
import { applyCommand } from '../../src/model/commands'
import { defaultTrackMix } from '../../src/model/mix'
import { defaultInstrument } from '../../src/model/notes'
import { createProject, createTrack, type AudioClip, type Project } from '../../src/model/project'
import { upgradeProject } from '../../src/model/upgrade'
import type { TakeNote } from '../../src/storage/takeJournal'

const RATE = 48_000
const BAR_SEC = 2 // Four beats at 120.

let project: Project
let states: RecordingState[]
let errors: string[]
let notes: Map<string, TakeNote>
let frames: Map<string, number>
let ctx: EventTarget & { currentTime: number; state: string }
let recordedSec: number
let unplug: () => void
let fillDisk: () => void
let micStops: number
let saveWorks: boolean
let deps: RecorderDeps

beforeEach(() => {
  vi.useFakeTimers()
  project = createProject('Demo')
  states = []
  errors = []
  notes = new Map()
  frames = new Map()
  ctx = Object.assign(new EventTarget(), { currentTime: 1, state: 'running' })
  recordedSec = 0
  micStops = 0
  saveWorks = true
  const microphone = {
    label: 'Test mic',
    reportedLatencySec: 0.01,
    onLevel: () => {},
    onEnded: (listener: () => void) => (unplug = listener),
    record: async () => RATE, // The first sample is heard at 1 s on the audio clock.
    stop: async () => {
      micStops++
      return { endFrame: 0, skippedFrames: 0 }
    },
  } as unknown as Microphone
  deps = {
    ctx: ctx as unknown as AudioContext,
    transport: {
      positionSec: 4,
      startedAtSec: 1.05 + BAR_SEC,
      play: vi.fn(async () => {}),
      stop: vi.fn(),
    },
    store: {
      create: async (id: string) => ({
        takePort: () => ({}),
        onError: (listener: (error: Error) => void) => (fillDisk = () => listener(new Error('full'))),
        close: async () => {
          frames.set(id, Math.round(recordedSec * RATE))
          return frames.get(id)!
        },
      }),
      hasRoomFor: async () => true,
      frameCount: async (id: string) => frames.get(id) ?? null,
      read: async (_id: string, _channels: number, from: number, count: number) => [
        new Float32Array(Math.max(0, Math.min(count, recordedSec * RATE - from))),
      ],
      savePeaks: async () => {},
      remove: async (id: string) => void frames.delete(id),
    } as unknown as RecorderDeps['store'],
    journal: {
      put: async (note) => void notes.set(note.assetId, note),
      list: async () => [...notes.values()],
      remove: async (id) => void notes.delete(id),
    },
    openMicrophone: vi.fn(async () => microphone),
    latencySec: () => 0.03,
    getProject: () => project,
    getArmedTrack: () => null,
    dispatch: (command) => void (project = applyCommand(project, command)),
    addAudio: () => {},
    save: vi.fn(async () => saveWorks),
    onState: (state) => void states.push(state),
    onMessage: (message) => void errors.push(message),
  }
})

const settle = () => vi.advanceTimersByTimeAsync(0)
/** Lets the count-in finish and some seconds of the take pass. */
async function performFor(sec: number) {
  await settle()
  await vi.advanceTimersByTimeAsync((BAR_SEC + sec) * 1000 + 60)
  ctx.currentTime += BAR_SEC + 0.05 + sec
  recordedSec = BAR_SEC + 0.05 + sec
}

test('the clip skips the count-in and the delay', () => {
  const clip = takeClip({ frames: 480_000, firstFrame: 48_000, startedAtSec: 3.05, latencySec: 0.03 })!
  expect(clip.offsetSec).toBeCloseTo(2.08, 9)
  expect(clip.durationSec).toBeCloseTo(7.92, 9)
  expect(takeClip({ frames: 100_000, firstFrame: 48_000, startedAtSec: 3.05, latencySec: 0.03 })).toBeNull()
})

test('a take becomes a clip at the playhead on a new track, and is then no longer noted', async () => {
  const recorder = createRecorder(deps)
  void recorder.toggle()
  await performFor(3)
  expect([...notes.values()]).toMatchObject([{ startBeat: 8, name: 'Recording 1', offsetSec: expect.closeTo(2.08, 6) }])
  await recorder.toggle()
  expect(states).toEqual(['starting', 'counting', 'recording', 'finishing', 'off'])
  expect(project.tracks.map((t) => t.name)).toEqual(['Recording 1'])
  const [clip] = project.tracks[0]!.clips as AudioClip[]
  expect(clip).toMatchObject({ startBeat: 8, offsetSec: expect.closeTo(2.08, 6), durationSec: expect.closeTo(2.97, 6) })
  expect(project.assets[clip!.assetId]).toMatchObject({ channels: 1, name: 'Recording 1' })
  expect(deps.transport.play).toHaveBeenCalledWith({ countInBeats: 4, silentTrackId: project.tracks[0]!.id })
  expect(notes.size).toBe(0)
  expect(errors).toEqual([])
})

test('stopping during the count-in leaves nothing behind', async () => {
  const recorder = createRecorder(deps)
  void recorder.toggle()
  await settle()
  recordedSec = 1
  await recorder.toggle()
  expect(project.tracks).toEqual([])
  expect(notes.size + frames.size).toBe(0)
  expect(micStops).toBeGreaterThan(0)
  expect(states.at(-1)).toBe('off')
})

test('record pressed twice quickly opens the microphone once and lets it go', async () => {
  const recorder = createRecorder(deps)
  void recorder.toggle()
  await recorder.toggle()
  expect(deps.openMicrophone).toHaveBeenCalledOnce()
  expect(micStops).toBeGreaterThan(0)
  expect(project.tracks).toEqual([])
  expect(states.at(-1)).toBe('off')
})

test('the note can recover the take before the count-in is over', async () => {
  const recorder = createRecorder(deps)
  void recorder.toggle()
  await settle()
  expect(states.at(-1)).toBe('counting')
  expect([...notes.values()]).toMatchObject([{ offsetSec: expect.closeTo(2.08, 6) }])
  await recorder.toggle()
})

test('stopping before playback begins leaves no clip, however long capture ran', async () => {
  // Left over from an earlier playback.
  Object.assign(deps.transport, { startedAtSec: 1 })
  let opened!: () => void
  const create = deps.store.create
  deps.store.create = async (...args) => {
    await new Promise<void>((resolve) => (opened = resolve))
    return create(...args)
  }
  const recorder = createRecorder(deps)
  const done = recorder.toggle()
  await settle()
  void recorder.toggle()
  recordedSec = 0.5
  opened()
  await done
  expect(deps.transport.play).not.toHaveBeenCalled()
  expect(project.tracks).toEqual([])
})

test('refused permission: a message, no new track, and a retry works', async () => {
  vi.mocked(deps.openMicrophone).mockRejectedValueOnce(new MicrophoneError('denied', null))
  const recorder = createRecorder(deps)
  await recorder.toggle()
  expect(errors[0]).toMatch(/allow/i)
  expect(project.tracks).toEqual([])
  expect(states.at(-1)).toBe('off')
  void recorder.toggle()
  await performFor(1)
  await recorder.toggle()
  expect(project.tracks[0]!.clips).toHaveLength(1)
})

for (const [what, happen, says] of [
  ['unplugging', () => unplug(), /unplugged|disconnected/i],
  ['a full disk', () => fillDisk(), /storage/i],
  [
    'audio stopping',
    () => {
      ctx.state = 'suspended'
      ctx.dispatchEvent(new Event('statechange'))
    },
    /audio/i,
  ],
] as const) {
  test(`${what} during the count-in says nothing was recorded`, async () => {
    const recorder = createRecorder(deps)
    const done = recorder.toggle()
    await settle()
    recordedSec = 1
    happen()
    await done
    expect(project.tracks).toEqual([])
    expect(errors).toEqual([expect.stringMatching(says)])
    expect(errors[0]).toMatch(/nothing was recorded/i)
  })

  test(`${what} keeps the take and says why`, async () => {
    const recorder = createRecorder(deps)
    const done = recorder.toggle()
    await performFor(2)
    happen()
    await done
    expect(project.tracks[0]!.clips).toHaveLength(1)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(says)
    expect(states.at(-1)).toBe('off')
  })
}

test('a take whose project could not be saved stays noted', async () => {
  saveWorks = false
  const recorder = createRecorder(deps)
  void recorder.toggle()
  await performFor(1)
  await recorder.toggle()
  expect(project.tracks[0]!.clips).toHaveLength(1)
  expect(notes.size).toBe(1)
})

test('a take that cannot be added after recording is kept for the next open', async () => {
  deps.store.read = async () => {
    throw new Error('unreadable')
  }
  const recorder = createRecorder(deps)
  void recorder.toggle()
  await performFor(2)
  await recorder.toggle()
  expect(errors).toEqual([expect.stringMatching(/reload/i)])
  expect([...notes.values()]).toMatchObject([{ offsetSec: expect.closeTo(2.08, 6) }])
  expect(frames.size).toBe(1)
  expect(project.tracks).toHaveLength(1)
})

test('low storage is mentioned before recording, which still goes ahead', async () => {
  deps.store.hasRoomFor = async (bytes) => bytes < 40e6
  const recorder = createRecorder(deps)
  void recorder.toggle()
  await performFor(1)
  expect(errors).toEqual([expect.stringMatching(/less than 10 minutes/)])
  await recorder.toggle()
  expect(project.tracks[0]!.clips).toHaveLength(1)
})

const note = (change: Partial<TakeNote> = {}): TakeNote => ({
  assetId: 'take1',
  trackId: 't1',
  name: 'Recording 1',
  startBeat: 8,
  offsetSec: 2,
  ...change,
})

test('recovery puts a noted take back on its track, or on a new one', async () => {
  recordedSec = 5
  frames.set('take1', 5 * RATE)
  const track = { id: 't1', name: 'Vocals', color: '#c8553d', mix: defaultTrackMix, instrument: null, clips: [] }
  for (const [tracks, name] of [[[track], 'Vocals'], [[], 'Recording 1']] as const) {
    const result = await recoverTakes({ ...project, tracks: [...tracks] }, [note()], deps.store)
    expect(result.recovered).toEqual(['Recording 1'])
    expect(result.project.tracks).toHaveLength(1)
    expect(result.project.tracks[0]).toMatchObject({
      name,
      clips: [{ assetId: 'take1', startBeat: 8, offsetSec: 2, durationSec: 3 }],
    })
  }
})

test('a take noted by the previous version is recovered with neutral settings', async () => {
  recordedSec = 5
  frames.set('take1', 5 * RATE)
  const { master: _, ...old } = { ...project, schemaVersion: 1 as const }
  const { project: recovered } = await recoverTakes(upgradeProject(old), [note()], deps.store)
  expect(recovered.tracks[0]!.mix).toEqual(defaultTrackMix)
})

test('recovery skips takes already in the project, never started, or empty', async () => {
  recordedSec = 5
  frames.set('take1', 5 * RATE)
  const once = await recoverTakes(project, [note()], deps.store)
  for (const [from, notes] of [
    [once.project, [note()]],
    [project, [note({ offsetSec: null })]],
    [project, [note({ assetId: 'missing' })]],
  ] as const) {
    const again = await recoverTakes(from, [...notes], deps.store)
    expect(again.recovered).toEqual([])
    expect(again.project).toBe(from)
  }
})

test('an instrument track is never recorded on', async () => {
  const track = createTrack({ id: 'd', name: 'Drums', color: '', instrument: defaultInstrument('drums') })
  project = { ...project, tracks: [track] }
  deps.getArmedTrack = () => 'd'
  recordedSec = 5
  const recorder = createRecorder(deps)
  const done = recorder.toggle()
  await vi.waitFor(() => expect(states).toContain('counting'))
  await recorder.toggle()
  await done
  expect(project.tracks[0]).toBe(track)
  expect(project.tracks[1]!.name).toBe('Recording 1')
})
