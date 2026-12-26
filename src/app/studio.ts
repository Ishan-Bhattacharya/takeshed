import { listInputs, openMicrophone, type Microphone } from '../engine/microphone'
import { outputLatencySec } from '../engine/quirks'
import { LiveNotes } from '../engine/liveNotes'
import { Mixer } from '../engine/mixer'
import { ExportError } from '../engine/render'
import { Sounds } from '../engine/sounds'
import type { ReadAudio } from '../engine/streamPlayer'
import { Transport } from '../engine/transport'
import { clipEndBeat, findClip, freeBar } from '../model/clips'
import { applyCommand, type Command } from '../model/commands'
import { emptyHistory, record, redo, undo, type History, type Step } from '../model/history'
import { isMixCommand, type MixCommand } from '../model/mix'
import { defaultInstrument, type Instrument, type NoteClip, type Pattern } from '../model/notes'
import { createProject, createTrack, isNoteClip, usedAssetIds, type Id, type Project, type Track } from '../model/project'
import { nextGridBeat, type Grid } from '../model/snap'
import { secToBeats } from '../model/time'
import { UnsupportedProjectError } from '../model/upgrade'
import { createOpfsAssetStore } from '../storage/assetStore'
import { createAutosave, type SaveStatus } from '../storage/autosave'
import { createPcmStore, SAMPLE_RATE } from '../storage/pcmStore'
import { takeJournal } from '../storage/takeJournal'
import {
  deleteProject,
  listProjects,
  loadLatestProject,
  loadProject,
  markLatest,
  saveProject,
  usedAudio,
  type ProjectSummary,
} from '../storage/projectStore'
import { download, exportWav, fileName } from './exportWav'
import { importAudio, TRACK_COLORS, type FailedImport } from './importAudio'
import { measureDelay } from './calibrate'
import { demoSong } from './demoSong'
import { rebuildPeaks } from './peaks'
import { forget, isProjectFile, OpenFileError, openProjectFile, PROJECT_FILE, saveProjectFile } from './projectFile'
import { createRecorder, microphoneMessage, recoverTakes, type RecordingState } from './recording'
import { loadSettings, saveSettings, type Drawer } from './settings'
import { storeAudio } from './storeAudio'
import { audioBeingSaved, noteBeingSaved } from './beingSaved'
import { canKeepFiles } from './support'

const SITE_WAIT_MS = 5000
const LOCK_WAIT_MS = 1000
/** One or two can happen to anyone, and may not even be heard. */
const TOO_MANY_GAPS = 3
const DROPOUT_MESSAGES = {
  storage: "Playback skipped, because the saved audio couldn't be read quickly enough.",
  computer:
    "Playback skipped, because this computer can't keep up with the song. Turning off some effects helps. Exports are not affected.",
}

export interface StudioState {
  phase: 'loading' | 'ready' | 'locked' | 'blocked' | 'noStorage'
  /** Why the project could not be opened, when phase is 'blocked'. */
  blockedReason: string
  project: Project
  canUndo: boolean
  canRedo: boolean
  selectedClipId: Id | null
  /** The note clip selected last. It stays open in the Notes panel when the selection is cleared. */
  editedClipId: Id | null
  /** The track whose effects and notes are shown. */
  selectedTrackId: Id | null
  /** The panel open under the timeline. */
  drawer: Drawer | null
  snap: Grid
  saveStatus: SaveStatus
  errors: string[]
  isPlaying: boolean
  metronomeOn: boolean
  isImporting: boolean
  /** How far an export has got, from 0 to 1. Null when there is none. */
  exporting: { fraction: number } | null
  /** Whether the browser has promised not to clear saved audio. Null until it has been asked. */
  storageProtected: boolean | null
  recording: RecordingState
  armedTrackId: Id | null
  isCalibrating: boolean
  inputs: { deviceId: string; label: string }[]
  /** The chosen microphone, or null for the browser's default. */
  inputId: string | null
  /** Name of the microphone last opened, which its delay is remembered by. */
  inputLabel: string | null
  /** The measured or typed delay for that microphone. Null means the browser's estimate is used. */
  latencySec: number | null
  /** Goes up whenever the playhead is moved or started, so the timeline can bring it into view. */
  revealCount: number
  /** Goes up each time undo or redo is used, which abandons a drag in progress. */
  stepCount: number
}

export type ExportResult = { ok: true; peakDb: number } | { ok: false; message: string }

export type Studio = ReturnType<typeof createStudio>

/** Whether opening the page again would work. Any answer will do. */
const canReload = () =>
  fetch(location.href, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(SITE_WAIT_MS) }).then(
    () => true,
    () => false,
  )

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
  const mixer = new Mixer(ctx, ctx.destination)
  const readAudio: ReadAudio = async (id, from, frames) => {
    const channels = channelCounts.get(id)
    // Audio that could not be loaded has been reported already, so it just stays silent.
    return channels ? store.read(id, channels, from, frames) : []
  }
  const sounds = new Sounds(ctx.sampleRate)
  const reportNoAudio = () =>
    addErrors(["Couldn't start audio. Check that this device has a working sound output."])
  const liveNotes = new LiveNotes(ctx, (trackId) => mixer.input(trackId), sounds, reportNoAudio)
  const onDropout = (cause: keyof typeof DROPOUT_MESSAGES) => {
    if (dropoutReported) return
    dropoutReported = true
    addErrors([DROPOUT_MESSAGES[cause]])
  }
  const transport = new Transport(ctx, mixer, readAudio, onDropout, sounds)
  const listeners = new Set<() => void>()

  let state: StudioState = {
    phase: 'loading',
    blockedReason: '',
    project: createProject(),
    canUndo: false,
    canRedo: false,
    selectedClipId: null,
    editedClipId: null,
    selectedTrackId: null,
    drawer: loadSettings().drawer,
    snap: loadSettings().snap,
    saveStatus: 'saved',
    errors: [],
    isPlaying: false,
    metronomeOn: false,
    isImporting: false,
    exporting: null,
    storageProtected: null,
    recording: 'off',
    armedTrackId: null,
    isCalibrating: false,
    inputs: [],
    inputId: loadSettings().inputId,
    inputLabel: null,
    latencySec: null,
    revealCount: 0,
    stepCount: 0,
  }

  const warnBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault()
  let history: History = emptyHistory
  /** The project from before the take in progress, so that the whole take is one step. */
  let beforeTake: Project | null = null
  const update = (change: Partial<StudioState>) => {
    state = { ...state, ...change }
    const canStep = state.recording === 'off' && !state.isCalibrating
    state.canUndo = canStep && history.past.length > 0
    state.canRedo = canStep && history.future.length > 0
    if (state.saveStatus === 'saved' && !state.isImporting && !state.exporting && state.recording === 'off') {
      window.removeEventListener('beforeunload', warnBeforeLeaving)
    } else {
      window.addEventListener('beforeunload', warnBeforeLeaving)
    }
    listeners.forEach((listener) => listener())
  }
  const addErrors = (messages: string[]) => {
    const fresh = messages.filter((message) => !state.errors.includes(message))
    if (fresh.length > 0) update({ errors: [...state.errors, ...fresh] })
  }

  /** Takes whose first save failed. Once a later save works, they no longer need protecting. */
  const unsavedTakes = new Set<Id>()
  async function save(project: Project): Promise<void> {
    await saveProject(project)
    for (const id of unsavedTakes) {
      await takeJournal.remove(id).then(
        () => unsavedTakes.delete(id),
        () => {},
      )
    }
  }

  const autosave = createAutosave(save, (saveStatus) => update({ saveStatus }))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void autosave.flush()
  })

  function addAudio(id: Id, channels: number, waveform: Float32Array): void {
    channelCounts.set(id, channels)
    peaks.set(id, waveform)
  }

  /** Audio in some project, in an interrupted take, or in a file being saved. Null if that can't be known. */
  async function neededAudio(): Promise<Set<Id> | null> {
    const [used, takes] = await Promise.all([usedAudio(), takeJournal.list()])
    return used && new Set([...used, ...takes.map(({ assetId }) => assetId), ...audioBeingSaved()])
  }

  /** Forgets audio left behind by removed tracks or interrupted imports. Safe because this tab holds the lock. */
  async function discardUnusedFiles(project: Project): Promise<Project> {
    const used = usedAssetIds(project)
    try {
      const needed = await neededAudio()
      if (needed) await Promise.all([store.keepOnly(needed), originals.keepOnly(needed)])
    } catch {
      // The next open tries again.
    }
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
    const converted = new Set<Id>()
    for (const id of usedAssetIds(project)) {
      const asset = project.assets[id]
      try {
        if (!asset) throw new Error('missing')
        addAudio(id, asset.channels, await loadWaveform(id, asset.channels))
        converted.add(id)
      } catch {
        errors.push(`Couldn't load ${asset?.name ?? 'an audio file'}, so its track will be silent.`)
      }
    }
    // These now have a complete copy, so their originals are no longer needed.
    await originals.remove(converted).catch(() => {})
    return errors
  }

  async function askToProtectStorage(): Promise<void> {
    if (state.storageProtected !== null) return
    update({ storageProtected: await navigator.storage.persist().catch(() => false) })
  }

  /** Puts back takes cut off by a crash. Must run before unused files are deleted. */
  async function restoreTakes(from: Project): Promise<{ project: Project; messages: string[]; canTidy: boolean }> {
    try {
      const ids = new Set((await listProjects()).map(({ id }) => id))
      // Takes made in another project wait until that one is opened.
      const isElsewhere = (id?: Id) => id !== undefined && id !== from.id && ids.has(id)
      const notes = (await takeJournal.list()).filter(({ projectId }) => !isElsewhere(projectId))
      const { project, recovered } = await recoverTakes(from, notes, store)
      if (recovered.length > 0) await saveProject(project)
      await Promise.all(notes.map((note) => takeJournal.remove(note.assetId)))
      const messages = recovered.map((name) => `Recovered ${name}, which was cut off when Takeshed last closed.`)
      return { project, messages, canTidy: true }
    } catch {
      const message = "Couldn't check for an interrupted recording. Reload to try again."
      return { project: from, messages: [message], canTidy: false }
    }
  }

  /** A disk that is full now must not lock away what was kept before. */
  async function hasSavedWork(): Promise<boolean> {
    try {
      return (await listProjects()).length > 0 || (await takeJournal.list()).length > 0
    } catch {
      return false
    }
  }

  async function open(): Promise<void> {
    if (!(await claimProject())) return update({ phase: 'locked' })
    if (!(await hasSavedWork())) {
      // What a deleted project left behind may be all that fills the disk.
      await discardUnusedFiles(state.project)
      if (!(await canKeepFiles(store))) return update({ phase: 'noStorage' })
    }
    let project: Project
    let messages: string[]
    try {
      const saved = await loadLatestProject()
      const restored = await restoreTakes(saved ?? state.project)
      project = restored.canTidy ? await discardUnusedFiles(restored.project) : restored.project
      messages = restored.messages
    } catch (error) {
      const blockedReason =
        error instanceof UnsupportedProjectError
          ? error.message
          : "Your browser wouldn't let Takeshed open its saved work. Reload to try again."
      return update({ phase: 'blocked', blockedReason })
    }
    const errors = [...messages, ...(await loadAudio(project))]
    transport.setProject(project)
    update({ phase: 'ready', project, errors })
  }

  const isBusy = () => isTakeRunning() || state.isImporting || state.exporting !== null

  /**
   * Leaves this project for the one that choose() makes the latest. Opening the page again is the one way a project
   * is opened, so nothing of the old one can linger.
   */
  async function switchProject(choose: () => Promise<void>): Promise<boolean> {
    const { phase, project } = state
    if ((phase !== 'ready' && phase !== 'blocked') || isBusy()) return false
    transport.stop()
    // Nothing can be edited from here on, so nothing can be saved after the other project is chosen.
    update({ phase: 'loading', isPlaying: false })
    const stay = (message: string) => {
      update({ phase })
      addErrors([message])
      return false
    }
    if (phase === 'ready') {
      await autosave.flush()
      if (state.saveStatus !== 'saved') return stay("Couldn't save this project, so it stays open. Try again.")
    }
    if (!(await canReload())) {
      return stay("Couldn't reach Takeshed's site, so nothing was changed. Check your connection, and try again.")
    }
    try {
      await choose()
    } catch {
      return stay("Your browser couldn't open the other project. Try again.")
    }
    const isUntouched = project.tracks.length === 0 && ['', 'Untitled'].includes(project.name.trim())
    if (phase === 'ready' && isUntouched) await deleteIfEmpty(project.id).catch(() => {})
    location.reload()
    return true
  }

  /** Unless a take that couldn't be restored is still waiting for it. */
  async function deleteIfEmpty(id: Id): Promise<void> {
    const takes = await takeJournal.list()
    if (!takes.some(({ projectId }) => projectId === id)) await deleteProject(id)
  }

  /** Opens a project file as a new project. */
  async function openFile(file: Blob): Promise<void> {
    const { phase } = state
    if ((phase !== 'ready' && phase !== 'blocked') || isBusy()) return
    update({ isImporting: true })
    let project: Project
    try {
      project = await openProjectFile(file, store)
    } catch (error) {
      return addErrors([error instanceof OpenFileError ? error.message : "Couldn't open this file."])
    } finally {
      update({ isImporting: false })
    }
    if (!(await switchProject(() => saveProject(project)))) await forget(usedAssetIds(project), store)
  }

  /** Downloads the project with its audio, for keeping or sharing. */
  async function saveFile(): Promise<void> {
    if (state.phase !== 'ready' || isBusy()) return
    try {
      const { file, missing } = await saveProjectFile(state.project, store)
      if (missing.length > 0) addErrors([`The file was saved without ${missing.join(', ')}, which couldn't be found.`])
      noteBeingSaved(usedAssetIds(state.project), file.size)
      download(file, fileName(state.project.name, PROJECT_FILE))
    } catch {
      addErrors(["Couldn't save the project as a file. Try again."])
    }
  }

  /** Files dropped on the page: audio goes into this project, then a project is opened. */
  async function openFiles(files: File[]): Promise<void> {
    await importFiles(files.filter((file) => !isProjectFile(file)))
    const project = files.find(isProjectFile)
    if (project) await openFile(project)
  }

  /** Every saved project, and the open one even if it is new. */
  async function projects(): Promise<ProjectSummary[]> {
    if (state.phase === 'ready') await autosave.flush()
    const saved = await listProjects()
    const { id, name, tracks } = state.project
    if (state.phase !== 'ready' || saved.some((other) => other.id === id)) return saved
    return [{ id, name, savedAt: Date.now(), trackCount: tracks.length }, ...saved]
  }

  async function removeProject(id: Id): Promise<void> {
    if (state.phase === 'ready' && id === state.project.id) return void (await switchProject(() => deleteProject(id)))
    if (isBusy()) return
    const project = await loadProject(id).catch(() => null)
    await deleteProject(id)
    const needed = project && (await neededAudio())
    if (!needed) return
    for (const audio of usedAssetIds(project)) {
      // Undo may still need what this session has loaded.
      if (!needed.has(audio) && !peaks.has(audio)) await store.remove(audio).catch(() => {})
    }
  }

  function apply(command: Command, mergeKey?: string, mergeMs?: number): void {
    const before = state.project
    const project = applyCommand(before, command)
    if (project === before) return
    if (!beforeTake) history = record(history, before, project, performance.now(), mergeKey, mergeMs)
    else if (isMixCommand(command)) {
      // Undoing the take should leave this in place, so it becomes an earlier step.
      const changed = applyCommand(beforeTake, command)
      history = record(history, beforeTake, changed, performance.now(), mergeKey, mergeMs)
      beforeTake = changed
    }
    show(project)
  }

  function step(move: (history: History, current: Project) => Step | null): void {
    if (state.phase !== 'ready' || isTakeRunning()) return
    update({ stepCount: state.stepCount + 1 })
    const next = move(history, state.project)
    if (!next) return
    history = next.history
    show(next.project)
  }

  function show(project: Project): void {
    transport.setProject(project)
    const isArmed = project.tracks.some((track) => track.id === state.armedTrackId)
    const selected = findClip(project, state.selectedClipId)
    const hasMoved = selected !== null && selected.track.id !== findClip(state.project, state.selectedClipId)?.track.id
    const isTrackKept = project.tracks.some((track) => track.id === state.selectedTrackId)
    update({
      project,
      armedTrackId: isArmed ? state.armedTrackId : null,
      selectedClipId: selected ? state.selectedClipId : null,
      selectedTrackId: hasMoved ? selected.track.id : isTrackKept ? state.selectedTrackId : null,
    })
    autosave.queue(project)
  }

  /** Anything that would move a take while it is being made has to wait. */
  const isTakeRunning = () => state.recording !== 'off' || state.isCalibrating

  /** Quick repeats with the same merge key are undone together. */
  function dispatch(command: Command, mergeKey = command.type === 'setTempo' ? 'tempo' : undefined, mergeMs?: number): void {
    const isAllowed = command.type === 'renameProject' || (isMixCommand(command) && !state.isCalibrating)
    if (isTakeRunning() && !isAllowed) return
    apply(command, mergeKey, mergeMs)
  }

  /** For sliders. A whole drag is one step however long it takes, and so are quick key presses. */
  function dispatchSlider(command: Command, key: string, drag: number | null): void {
    if (drag === null) dispatch(command, key)
    else dispatch(command, `${key}-${drag}`, Infinity)
  }
  const setMix = (command: MixCommand, setting: string, drag: number | null) =>
    dispatchSlider(command, `mix-${command.type === 'setMaster' ? 'master' : command.trackId}-${setting}`, drag)

  let isMixTooLoud = false
  let levelFrame = 0
  function masterPeak(): number {
    const peak = mixer.peak('master')
    if (peak >= 1) isMixTooLoud = true
    return peak
  }
  /** How often the browser has run out of sound. Not every browser says. */
  const countGaps = () => (ctx as AudioContext & { playbackStats?: { underrunEvents: number } }).playbackStats?.underrunEvents ?? 0
  let gapsBefore = 0
  /** Checks the level for as long as the song plays, whether or not the mixer is open. */
  function watchLevel(): void {
    cancelAnimationFrame(levelFrame)
    if (!transport.isPlaying) return
    masterPeak()
    if (countGaps() - gapsBefore >= TOO_MANY_GAPS) onDropout('computer')
    levelFrame = requestAnimationFrame(watchLevel)
  }
  const meter = { peak: 0, clipped: false }
  let preview: Promise<Microphone | null> | null = null
  let wantsPreview = false

  async function openInput(): Promise<Microphone> {
    await endPreview()
    const microphone = await openMicrophone(ctx, state.inputId ?? undefined)
    const { label } = microphone
    if (microphone.isSubstitute) {
      addErrors([`Your chosen microphone isn't connected, so ${label} is being used instead.`])
    }
    update({ inputLabel: label, latencySec: loadSettings().latencySec[label] ?? null })
    listInputs().then(
      (inputs) => update({ inputs }),
      () => {},
    )
    let listener: (peaks: Float32Array) => void = () => {}
    microphone.onLevel((peaks) => {
      meter.peak = Math.max(...peaks)
      meter.clipped ||= meter.peak >= 1
      listener(peaks)
    })
    return { ...microphone, onLevel: (next) => void (listener = next) }
  }

  async function endPreview(): Promise<void> {
    const open = preview
    preview = null
    await (await open)?.stop()
    meter.peak = 0
  }

  /** Keeps the microphone open to show its level, without recording. */
  async function openPreview(): Promise<void> {
    wantsPreview = true
    if (isTakeRunning() || preview) return
    const opening = openInput().catch((error: unknown) => {
      addErrors([microphoneMessage(error)])
      return null
    })
    // Set after openInput has closed any earlier preview.
    preview = opening
    await opening
    if (!wantsPreview && preview === opening) await endPreview()
  }

  async function closePreview(): Promise<void> {
    wantsPreview = false
    await endPreview()
  }

  const recorder = createRecorder({
    ctx,
    transport,
    store,
    journal: takeJournal,
    openMicrophone: () => {
      meter.clipped = false
      return openInput()
    },
    latencySec: (microphone) =>
      // Not every browser reports all of these.
      state.latencySec ?? (ctx.baseLatency || 0) + outputLatencySec(ctx) + microphone.reportedLatencySec,
    getProject: () => state.project,
    getArmedTrack: () => state.armedTrackId,
    dispatch: apply,
    addAudio: (asset, waveform) => addAudio(asset.id, asset.channels, waveform),
    async save(assetId) {
      await autosave.flush()
      const isSaved = state.saveStatus === 'saved'
      if (!isSaved) unsavedTakes.add(assetId)
      return isSaved
    },
    onState(recording) {
      if (recording === 'starting') beforeTake = state.project
      if (recording === 'off') {
        if (beforeTake) history = record(history, beforeTake, state.project, performance.now())
        beforeTake = null
        meter.peak = 0
        void askToProtectStorage()
      }
      const isPlaying = transport.isPlaying && recording !== 'off'
      update({ recording, isPlaying, revealCount: state.revealCount + (recording === 'counting' ? 1 : 0) })
      watchLevel()
    },
    onMessage: (message) => addErrors([message]),
  })

  async function toggleRecord(): Promise<void> {
    if (state.phase !== 'ready' || state.isImporting || state.isCalibrating || state.exporting) return
    if (state.recording === 'off') {
      dropoutReported = false
      gapsBefore = countGaps()
      isMixTooLoud = false
      transport.stop()
    }
    await recorder.toggle()
  }

  function setLatency(latencySec: number | null): void {
    if (state.inputLabel === null) return
    const clean = latencySec === null || !Number.isFinite(latencySec) ? null : Math.min(0.5, Math.max(0, latencySec))
    const settings = loadSettings()
    const { [state.inputLabel]: _old, ...others } = settings.latencySec
    saveSettings({ ...settings, latencySec: clean === null ? others : { ...others, [state.inputLabel]: clean } })
    update({ latencySec: clean })
  }

  async function calibrate(): Promise<{ ok: true; delaySec: number } | { ok: false }> {
    if (state.phase !== 'ready' || isTakeRunning() || state.exporting) return { ok: false }
    transport.stop()
    update({ isCalibrating: true, isPlaying: false })
    try {
      const delaySec = await measureDelay(ctx, await openInput(), store)
      if (delaySec === null) return { ok: false }
      setLatency(delaySec)
      return { ok: true, delaySec }
    } catch (error) {
      addErrors([microphoneMessage(error)])
      return { ok: false }
    } finally {
      update({ isCalibrating: false })
    }
  }

  async function importFiles(files: File[]): Promise<void> {
    if (files.length === 0 || state.phase !== 'ready' || isTakeRunning() || state.exporting) return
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
          apply(added.command)
          void askToProtectStorage()
        }
        addErrors(result.failed.map(importError))
      }
    } finally {
      update({ isImporting: false })
    }
  }

  let exportControl: AbortController | null = null

  function cancelExport(): void {
    exportControl?.abort()
    exportControl = null
    if (state.exporting) update({ exporting: null })
  }

  /** Renders the project as it is now and downloads it. Null when cancelled, or when it can't start. */
  async function startExport(): Promise<ExportResult | null> {
    if (state.phase !== 'ready' || state.exporting || state.isImporting || isTakeRunning()) return null
    transport.stop()
    const control = new AbortController()
    const { signal } = control
    exportControl = control
    const { project } = state
    update({ isPlaying: false, exporting: { fraction: 0 } })
    try {
      const { file, peakDb } = await exportWav(project, readAudio, {
        signal,
        onProgress: (fraction) => {
          if (!signal.aborted) update({ exporting: { fraction } })
        },
      })
      if (signal.aborted) return null
      download(file, fileName(project.name, '.wav'))
      return { ok: true, peakDb }
    } catch (error) {
      if (signal.aborted) return null
      const isKnown = error instanceof ExportError
      return { ok: false, message: isKnown ? error.message : "Couldn't export. The browser may be short of memory." }
    } finally {
      // A cancelled export must not end one started after it.
      if (exportControl === control) {
        exportControl = null
        update({ exporting: null })
      }
    }
  }

  async function togglePlay(): Promise<void> {
    if (state.isCalibrating || state.exporting) return
    if (state.recording !== 'off') return recorder.toggle()
    if (transport.isPlaying) {
      transport.stop()
    } else {
      dropoutReported = false
      gapsBefore = countGaps()
      isMixTooLoud = false
      try {
        await transport.play()
        // Firefox starts sounds only once the page is idle for a moment, so that comes before redrawing it.
        await new Promise((resolve) => setTimeout(resolve))
      } catch {
        reportNoAudio()
      }
    }
    update({ isPlaying: transport.isPlaying, revealCount: state.revealCount + (transport.isPlaying ? 1 : 0) })
    watchLevel()
  }

  function selectClip(selectedClipId: Id | null): void {
    if (selectedClipId === state.selectedClipId) return
    const found = findClip(state.project, selectedClipId)
    update({
      selectedClipId,
      selectedTrackId: found?.track.id ?? state.selectedTrackId,
      editedClipId: found && isNoteClip(found.clip) ? selectedClipId : state.editedClipId,
    })
  }

  function setDrawer(drawer: Drawer | null): void {
    saveSettings({ ...loadSettings(), drawer })
    update({ drawer })
  }

  const newNoteClip = (place: { startBeat: number; lengthBeats: number }): NoteClip => ({
    id: crypto.randomUUID(),
    ...place,
    offsetBeats: 0,
    pattern: { bars: 1, notes: [] },
  })

  function addTrack(fields: Pick<Track, 'name' | 'clips' | 'instrument'>): void {
    const color = TRACK_COLORS[state.project.tracks.length % TRACK_COLORS.length]!
    dispatch({ type: 'addEmptyTrack', track: createTrack({ id: crypto.randomUUID(), color, ...fields }) })
  }

  /** Runs an edit that makes a clip, and selects that clip if it was made. */
  function dispatchNewClip(command: Command & { newClipId: Id }): void {
    dispatch(command)
    if (findClip(state.project, command.newClipId)) selectClip(command.newClipId)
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
    projects,
    openProject: (id: Id) => switchProject(() => markLatest(id)),
    openFile,
    openFiles,
    saveFile,
    openDemo: () => switchProject(() => saveProject(demoSong())),
    newProject: () => switchProject(() => saveProject(createProject())),
    deleteProject: removeProject,
    undo: () => step(undo),
    redo: () => step(redo),
    selectClip,
    selectTrack(selectedTrackId: Id | null) {
      if (selectedTrackId !== state.selectedTrackId) update({ selectedTrackId })
    },
    setDrawer,
    setMix,
    /** Plays a note by hand until noteOff. Drums ring out on their own. */
    noteOn(trackId: Id, pitch: number) {
      const track = state.project.tracks.find(({ id }) => id === trackId)
      if (track && !state.isCalibrating) liveNotes.on(track, pitch)
    },
    noteOff: (trackId: Id, pitch: number) => liveNotes.off(trackId, pitch),
    /** The loudest recent sample of a track or of the whole mix, where 1 is full scale. */
    peak(id: Id | 'master') {
      return id === 'master' ? masterPeak() : mixer.peak(id)
    },
    /** Whether the mix has reached full scale since playback last started. */
    isMixTooLoud: () => isMixTooLoud,
    splitSelected() {
      const clipId = state.selectedClipId
      const beat = secToBeats(transport.positionSec, state.project.bpm)
      if (clipId) dispatchNewClip({ type: 'splitClip', clipId, beat, newClipId: crypto.randomUUID() })
    },
    /** The copy starts on the first grid line after the clip, so that repeating this makes a loop. */
    duplicate(clipId = state.selectedClipId) {
      const clip = findClip(state.project, clipId)?.clip
      if (!clip) return
      const startBeat = nextGridBeat(clipEndBeat(clip, state.project.bpm), state.snap)
      dispatchNewClip({ type: 'duplicateClip', clipId: clip.id, newClipId: crypto.randomUUID(), startBeat })
    },
    removeSelected() {
      if (state.selectedClipId) dispatch({ type: 'removeClip', clipId: state.selectedClipId })
    },
    setSnap(snap: Grid) {
      saveSettings({ ...loadSettings(), snap })
      update({ snap })
    },
    importFiles,
    startExport,
    cancelExport,
    /** Names of the audio in use that could not be loaded. */
    missingAudio: () =>
      [...usedAssetIds(state.project)]
        .filter((id) => !channelCounts.has(id))
        .map((id) => state.project.assets[id]?.name ?? 'An audio file'),
    togglePlay,
    toggleRecord,
    armTrack(armedTrackId: Id | null) {
      if (!isTakeRunning()) update({ armedTrackId })
    },
    addTrack: () => addTrack({ name: `Track ${state.project.tracks.length + 1}`, clips: [], instrument: null }),
    /** Adds a track with an empty clip at the playhead, ready to edit. */
    addInstrumentTrack(type: Instrument['type']) {
      if (isTakeRunning()) return
      const kind = type === 'drums' ? 'Drums' : 'Synth'
      const names = new Set(state.project.tracks.map(({ name }) => name))
      let name = kind
      for (let i = 2; names.has(name); i++) name = `${kind} ${i}`
      const { bpm, beatsPerBar } = state.project
      const bar = Math.floor(secToBeats(transport.positionSec, bpm) / beatsPerBar + 1e-6)
      const clip = newNoteClip({ startBeat: bar * beatsPerBar, lengthBeats: beatsPerBar })
      addTrack({ name, clips: [clip], instrument: defaultInstrument(type) })
      selectClip(clip.id)
      setDrawer('notes')
    },
    /** Adds an empty clip in the bar around this beat, or the next free one. */
    addNoteClip(trackId: Id, beat: number) {
      const track = state.project.tracks.find(({ id }) => id === trackId)
      if (!track?.instrument) return
      const clip = newNoteClip(freeBar(track, beat, state.project.bpm))
      dispatch({ type: 'addNoteClip', trackId, clip })
      if (findClip(state.project, clip.id)) selectClip(clip.id)
    },
    /**
     * Changes with the same gesture number are one undo step. With the same name they are too, if they follow
     * each other quickly, as when a key is held.
     */
    setPattern(clipId: Id, pattern: Pattern, gesture: number | string | null) {
      const key = gesture === null ? undefined : `pattern-${clipId}-${gesture}`
      dispatch({ type: 'setPattern', clipId, pattern }, key, typeof gesture === 'string' ? undefined : Infinity)
    },
    setInstrument(trackId: Id, instrument: Instrument, setting: string, drag: number | null) {
      dispatchSlider({ type: 'setInstrument', trackId, instrument }, `sound-${trackId}-${setting}`, drag)
    },
    /** The take in progress, for drawing. */
    liveTake: () => recorder.live,
    meter: meter as Readonly<typeof meter>,
    openPreview,
    closePreview,
    async chooseInput(inputId: string | null) {
      if (isTakeRunning()) return
      saveSettings({ ...loadSettings(), inputId })
      update({ inputId })
      if (!wantsPreview) return
      await endPreview()
      // The settings may have been closed in the meantime.
      if (wantsPreview) await openPreview()
    },
    setLatency,
    calibrate,
    seek(sec: number) {
      if (isTakeRunning()) return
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
