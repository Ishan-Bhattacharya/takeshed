import { Transport } from '../engine/transport'
import { applyCommand, type Command } from '../model/commands'
import { createProject, usedAssetIds, type Id, type Project } from '../model/project'
import { createOpfsAssetStore } from '../storage/assetStore'
import { createAutosave, type SaveStatus } from '../storage/autosave'
import { createPcmStore, SAMPLE_RATE } from '../storage/pcmStore'
import { loadLatestProject, saveProject, UnsupportedProjectError } from '../storage/projectStore'
import { importAudio, type FailedImport } from './importAudio'
import { rebuildPeaks } from './peaks'
import { storeAudio } from './storeAudio'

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
  /** Whether the browser has promised not to clear saved audio. Null until it has been asked. */
  storageProtected: boolean | null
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
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
  const store = createPcmStore()
  const originals = createOpfsAssetStore()
  /** Waveforms of the audio that is ready to play, by asset. */
  const peaks = new Map<Id, Float32Array>()
  const channelCounts = new Map<Id, number>()
  const waitingFiles: File[] = []
  let dropoutReported = false
  const transport = new Transport(
    ctx,
    async (id, from, frames) => {
      const channels = channelCounts.get(id)
      // Audio that could not be loaded has been reported already, so it just stays silent.
      return channels ? store.read(id, channels, from, frames) : []
    },
    () => {
      if (dropoutReported) return
      dropoutReported = true
      addErrors(["Playback skipped, because the saved audio couldn't be read quickly enough."])
    },
  )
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
    storageProtected: null,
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

  function addAudio(id: Id, channels: number, waveform: Float32Array): void {
    channelCounts.set(id, channels)
    peaks.set(id, waveform)
  }

  /** Forgets waveforms nothing shows. The stored audio stays until the next open. */
  function releaseUnusedAudio(project: Project): void {
    const used = usedAssetIds(project)
    for (const id of channelCounts.keys()) {
      if (used.has(id)) continue
      channelCounts.delete(id)
      peaks.delete(id)
    }
  }

  /** Forgets audio left behind by removed tracks or interrupted imports. Safe because this tab holds the lock. */
  async function discardUnusedFiles(project: Project): Promise<Project> {
    const used = usedAssetIds(project)
    // If this fails, the next open tries again.
    await Promise.all([store.keepOnly(used), originals.keepOnly(used)]).catch(() => {})
    return { ...project, assets: Object.fromEntries(Object.entries(project.assets).filter(([id]) => used.has(id))) }
  }

  async function loadWaveform(id: Id, channels: number): Promise<Float32Array> {
    const saved = await store.loadPeaks(id)
    if (saved && (await store.frameCount(id, channels))) return saved
    const original = await originals.get(id)
    if (original) return storeAudio(id, await ctx.decodeAudioData(await original.arrayBuffer()), store)
    if (await store.frameCount(id, channels)) return rebuildPeaks(store, id, channels)
    throw new Error('missing')
  }

  async function loadAudio(project: Project): Promise<string[]> {
    const errors: string[] = []
    const notConverted = new Set<Id>()
    for (const id of usedAssetIds(project)) {
      const asset = project.assets[id]
      try {
        if (!asset) throw new Error('missing')
        addAudio(id, asset.channels, await loadWaveform(id, asset.channels))
      } catch {
        notConverted.add(id)
        errors.push(`Couldn't load ${asset?.name ?? 'an audio file'}, so its track will be silent.`)
      }
    }
    // Everything else now has a complete copy, so its original is no longer needed.
    await originals.keepOnly(notConverted).catch(() => {})
    return errors
  }

  async function askToProtectStorage(): Promise<void> {
    if (state.storageProtected !== null) return
    update({ storageProtected: await navigator.storage.persist().catch(() => false) })
  }

  async function open(): Promise<void> {
    if (!(await claimProject())) return update({ phase: 'locked' })
    let project: Project
    try {
      const saved = await loadLatestProject()
      project = saved ? await discardUnusedFiles(saved) : state.project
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
          store,
          firstColorIndex: state.project.tracks.length,
        })
        for (const added of result.added) {
          addAudio(added.command.asset.id, added.command.asset.channels, added.peaks)
          dispatch(added.command)
          void askToProtectStorage()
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
      dropoutReported = false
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
