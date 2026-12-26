import { Transport } from '../engine/transport'
import { applyCommand, type Command } from '../model/commands'
import { createProject, usedAssetIds, type Id, type Project } from '../model/project'
import { createOpfsAssetStore } from '../storage/assetStore'
import { createAutosave, type SaveStatus } from '../storage/autosave'
import { loadLatestProject, saveProject, UnsupportedProjectError } from '../storage/projectStore'
import { importAudio, type FailedImport } from './importAudio'
import { computePeaks } from './peaks'

const LOCK_WAIT_MS = 1000

export interface StudioState {
  phase: 'loading' | 'ready' | 'locked' | 'blocked'
  /** Why the project could not be opened, when phase is 'blocked'. */
  blockedReason: string
  project: Project
  saveStatus: SaveStatus
  errors: string[]
  isPlaying: boolean
  metronomeOn: boolean
  isImporting: boolean
  /** Goes up whenever the playhead is moved or started, so the timeline can bring it into view. */
  revealCount: number
}

export type Studio = ReturnType<typeof createStudio>

/** Resolves true once this tab owns the project, and keeps it until the tab closes. */
function claimProject(): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      // Waiting briefly lets a reloaded page take over from its previous self.
      .request('tapeyard-project', { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, () => {
        resolve(true)
        return new Promise<never>(() => {})
      })
      .catch(() => resolve(false))
  })
}

const importError = ({ name, reason }: FailedImport) =>
  reason === 'unreadable'
    ? `Couldn't read ${name}. It may be damaged, or in a format this browser can't play.`
    : `Couldn't store ${name}. Your browser may be out of storage space.`

export function createStudio() {
  const ctx = new AudioContext()
  const buffers = new Map<Id, AudioBuffer>()
  const peaks = new Map<Id, Float32Array>()
  const waitingFiles: File[] = []
  const transport = new Transport(ctx, buffers)
  const assets = createOpfsAssetStore()
  const listeners = new Set<() => void>()

  let state: StudioState = {
    phase: 'loading',
    blockedReason: '',
    project: createProject(),
    saveStatus: 'saved',
    errors: [],
    isPlaying: false,
    metronomeOn: false,
    isImporting: false,
    revealCount: 0,
  }

  const warnBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault()
  const update = (change: Partial<StudioState>) => {
    state = { ...state, ...change }
    if (state.saveStatus === 'saved' && !state.isImporting) {
      window.removeEventListener('beforeunload', warnBeforeLeaving)
    } else {
      window.addEventListener('beforeunload', warnBeforeLeaving)
    }
    listeners.forEach((listener) => listener())
  }
  const addErrors = (messages: string[]) => {
    if (messages.length > 0) update({ errors: [...state.errors, ...messages] })
  }

  const autosave = createAutosave(saveProject, (saveStatus) => update({ saveStatus }))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void autosave.flush()
  })

  function addBuffer(id: Id, buffer: AudioBuffer): void {
    buffers.set(id, buffer)
    void computePeaks(buffer).then((result) => {
      // The track may have been removed while this was being worked out.
      if (buffers.get(id) !== buffer) return
      peaks.set(id, result)
      update({})
    })
  }

  /** Decoded audio is large, so drop it once nothing plays it. The stored file stays until the next open. */
  function releaseUnusedAudio(project: Project): void {
    const used = usedAssetIds(project)
    for (const id of buffers.keys()) {
      if (used.has(id)) continue
      buffers.delete(id)
      peaks.delete(id)
    }
  }

  /** Forgets audio left behind by removed tracks or interrupted imports. Safe because this tab holds the lock. */
  function discardUnusedFiles(project: Project): Project {
    const used = usedAssetIds(project)
    // If this fails, the next open tries again.
    assets.keepOnly(used).catch(() => {})
    return { ...project, assets: Object.fromEntries(Object.entries(project.assets).filter(([id]) => used.has(id))) }
  }

  async function loadAudio(project: Project): Promise<string[]> {
    const errors: string[] = []
    for (const id of usedAssetIds(project)) {
      const name = project.assets[id]?.name ?? 'an audio file'
      try {
        const blob = await assets.get(id)
        if (!blob) throw new Error('missing')
        addBuffer(id, await ctx.decodeAudioData(await blob.arrayBuffer()))
      } catch {
        errors.push(`Couldn't load ${name}, so its track will be silent.`)
      }
    }
    return errors
  }

  async function open(): Promise<void> {
    if (!(await claimProject())) return update({ phase: 'locked' })
    let project: Project
    try {
      const saved = await loadLatestProject()
      project = saved ? discardUnusedFiles(saved) : state.project
    } catch (error) {
      const blockedReason =
        error instanceof UnsupportedProjectError
          ? error.message
          : "Your browser wouldn't let Tapeyard open its saved work. Reload to try again."
      return update({ phase: 'blocked', blockedReason })
    }
    const errors = await loadAudio(project)
    transport.setProject(project)
    update({ phase: 'ready', project, errors })
  }

  function dispatch(command: Command): void {
    const project = applyCommand(state.project, command)
    if (project === state.project) return
    transport.setProject(project)
    releaseUnusedAudio(project)
    update({ project })
    autosave.queue(project)
  }

  async function importFiles(files: File[]): Promise<void> {
    if (files.length === 0 || state.phase !== 'ready') return
    waitingFiles.push(...files)
    if (state.isImporting) return
    update({ isImporting: true })
    try {
      // One file at a time, so each track appears, and is saved, as soon as it is ready.
      for (let file = waitingFiles.shift(); file; file = waitingFiles.shift()) {
        const result = await importAudio([file], {
          decode: (data) => ctx.decodeAudioData(data),
          assets,
          firstColorIndex: state.project.tracks.length,
        })
        for (const { command, buffer } of result.added) {
          addBuffer(command.asset.id, buffer)
          dispatch(command)
        }
        addErrors(result.failed.map(importError))
      }
    } finally {
      update({ isImporting: false })
    }
  }

  async function togglePlay(): Promise<void> {
    if (transport.isPlaying) {
      transport.stop()
    } else {
      try {
        await transport.play()
      } catch {
        addErrors(["Couldn't start audio. Check that this device has a working sound output."])
      }
    }
    update({ isPlaying: transport.isPlaying, revealCount: state.revealCount + (transport.isPlaying ? 1 : 0) })
  }

  void open()

  return {
    transport,
    buffers: buffers as ReadonlyMap<Id, AudioBuffer>,
    peaks: peaks as ReadonlyMap<Id, Float32Array>,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    dispatch,
    importFiles,
    togglePlay,
    seek(sec: number) {
      transport.seek(sec)
      update({ revealCount: state.revealCount + 1 })
    },
    setMetronome(metronomeOn: boolean) {
      transport.setMetronome(metronomeOn)
      update({ metronomeOn })
    },
    dismissErrors: () => update({ errors: [] }),
  }
}
