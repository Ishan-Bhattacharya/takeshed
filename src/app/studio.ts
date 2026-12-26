import { Transport } from '../engine/transport'
import { applyCommand, type Command } from '../model/commands'
import { createProject, type Id, type Project } from '../model/project'
import { createOpfsAssetStore } from '../storage/assetStore'
import { createAutosave, type SaveStatus } from '../storage/autosave'
import { loadLatestProject, saveProject, UnsupportedProjectError } from '../storage/projectStore'
import { importAudio, type FailedImport } from './importAudio'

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
  }

  const update = (change: Partial<StudioState>) => {
    state = { ...state, ...change }
    listeners.forEach((listener) => listener())
  }
  const addErrors = (messages: string[]) => {
    if (messages.length > 0) update({ errors: [...state.errors, ...messages] })
  }

  const warnBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault()
  const autosave = createAutosave(saveProject, (saveStatus) => {
    if (saveStatus === 'saved') window.removeEventListener('beforeunload', warnBeforeLeaving)
    else window.addEventListener('beforeunload', warnBeforeLeaving)
    update({ saveStatus })
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void autosave.flush()
  })

  async function loadAudio(project: Project): Promise<string[]> {
    const used = new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.assetId)))
    const errors: string[] = []
    for (const id of used) {
      const name = project.assets[id]?.name ?? 'an audio file'
      try {
        const blob = await assets.get(id)
        if (!blob) throw new Error('missing')
        buffers.set(id, await ctx.decodeAudioData(await blob.arrayBuffer()))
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
      project = (await loadLatestProject()) ?? state.project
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
    update({ project })
    autosave.queue(project)
  }

  async function importFiles(files: File[]): Promise<void> {
    if (files.length === 0 || state.isImporting || state.phase !== 'ready') return
    update({ isImporting: true })
    try {
      const result = await importAudio(files, {
        decode: (data) => ctx.decodeAudioData(data),
        assets,
        firstColorIndex: state.project.tracks.length,
      })
      for (const { command, buffer } of result.added) {
        buffers.set(command.asset.id, buffer)
        dispatch(command)
      }
      addErrors(result.failed.map(importError))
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
    update({ isPlaying: transport.isPlaying })
  }

  void open()

  return {
    transport,
    buffers: buffers as ReadonlyMap<Id, AudioBuffer>,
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
      // New state object, so the timeline redraws while stopped.
      update({})
    },
    setMetronome(metronomeOn: boolean) {
      transport.setMetronome(metronomeOn)
      update({ metronomeOn })
    },
    dismissErrors: () => update({ errors: [] }),
  }
}
