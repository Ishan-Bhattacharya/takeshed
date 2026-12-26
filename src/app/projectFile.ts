import { usedAssetIds, type AudioAsset, type Id, type Project } from '../model/project'
import { NewerFileError, ProjectFileError, readProject } from '../model/readProject'
import type { PcmStore } from '../storage/pcmStore'
import { readTar, tar } from '../storage/tar'
import { floatWavHeader, readFloatWav } from './floatWav'
import { PeakBuilder } from './peaks'

export const PROJECT_FILE = '.takeshed'
/** The second is from when Takeshed was called Tapeyard. */
export const PROJECT_FILES = [PROJECT_FILE, '.tapeyard']
const INDEX = 'project.json'
const SLICE_FRAMES = 96_000
const MAX_INDEX_BYTES = 50_000_000
/** The waveforms are stored as well as the audio, so a little more is needed than the file holds. */
const ROOM = 1.02

const FULL = "There isn't enough storage space to open this project."

interface Index {
  project: Project
  /** Where each recording is, by its id in the project. */
  audio: Record<Id, string>
}

/** The project and its audio as an archive of WAV files. Lists the audio that was missing. */
export async function saveProjectFile(
  project: Project,
  store: PcmStore,
): Promise<{ file: Blob; missing: string[] }> {
  const used = [...usedAssetIds(project)].flatMap((id) => project.assets[id] ?? [])
  const audio: Index['audio'] = {}
  const files: { name: string; data: Blob }[] = []
  const missing: string[] = []
  for (const [i, asset] of used.entries()) {
    const samples = await store.file(asset.id)
    if (!samples) {
      missing.push(asset.name)
      continue
    }
    const name = `audio/${String(i + 1).padStart(2, '0')} ${plainName(asset.name)}.wav`
    audio[asset.id] = name
    files.push({ name, data: new Blob([floatWavHeader(asset.channels, samples.size), samples]) })
  }
  const kept = { ...project, assets: Object.fromEntries(used.map((asset) => [asset.id, asset])) }
  const index = new Blob([JSON.stringify({ project: kept, audio } satisfies Index)])
  return { file: tar([{ name: INDEX, data: index }, ...files]), missing }
}

/** Short, and safe as a file name everywhere. */
const plainName = (name: string) =>
  [...name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _-]/gu, '')].slice(0, 20).join('').trim() || 'audio'

export class OpenFileError extends Error {}

/** Stores the audio of a project file, and returns its project, which is not saved yet. */
export async function openProjectFile(file: Blob, store: PcmStore): Promise<Project> {
  const stored: Id[] = []
  try {
    const { project, sounds } = await readIndex(file)
    const bytes = sounds.reduce((sum, { samples }) => sum + samples.size, 0)
    if (bytes > 0 && !(await store.hasRoomFor(bytes * ROOM))) throw new OpenFileError(FULL)
    for (const { asset, samples } of sounds) {
      stored.push(asset.id)
      await storeSamples(asset, samples, store)
    }
    return project
  } catch (error) {
    await forget(stored, store)
    if (error instanceof OpenFileError) throw error
    if (error instanceof NewerFileError) {
      throw new OpenFileError('This project was made with a newer version of Takeshed.', { cause: error })
    }
    const isFull = error instanceof DOMException && error.name === 'QuotaExceededError'
    throw new OpenFileError(isFull ? FULL : "This isn't a Takeshed project, or it's damaged.", { cause: error })
  }
}

export async function forget(ids: Iterable<Id>, store: PcmStore): Promise<void> {
  for (const id of ids) await store.remove(id).catch(() => {})
}

/** Checks everything that can be checked before anything is stored. */
async function readIndex(file: Blob) {
  const files = await readTar(file)
  const index = files.get(INDEX)
  if (!index || index.size > MAX_INDEX_BYTES) throw new ProjectFileError('no index')
  const saved = JSON.parse(await index.text()) as Partial<Index> | null
  const { project, assetIds } = readProject(saved?.project)
  const names = new Map(Object.entries(saved?.audio ?? {}))
  const sounds: { asset: AudioAsset; samples: Blob }[] = []
  for (const [oldId, id] of assetIds) {
    const name = names.get(oldId)
    // Audio that was already missing when the project was saved stays missing.
    if (name === undefined) continue
    const wav = files.get(name)
    if (!wav) throw new ProjectFileError('audio')
    const asset = project.assets[id]!
    sounds.push({ asset, samples: await readFloatWav(wav, asset.channels) })
  }
  return { project, sounds }
}

/** In slices, so that hours of audio never have to fit in memory. */
async function storeSamples({ id, channels }: AudioAsset, samples: Blob, store: PcmStore): Promise<void> {
  const writer = await store.create(id, channels)
  const builder = new PeakBuilder()
  const sliceBytes = SLICE_FRAMES * channels * Float32Array.BYTES_PER_ELEMENT
  let frames = 0
  let stored = 0
  try {
    for (let at = 0; at < samples.size; at += sliceBytes) {
      const slice = new Float32Array(await samples.slice(at, at + sliceBytes).arrayBuffer())
      // Not a sound at all, and one is enough to silence a track's effects for good.
      for (let i = 0; i < slice.length; i++) if (!Number.isFinite(slice[i])) slice[i] = 0
      const count = slice.length / channels
      builder.add(
        Array.from({ length: channels }, (_, channel) =>
          Float32Array.from({ length: count }, (_, i) => slice[i * channels + channel]!),
        ),
      )
      frames += count
      await writer.append(slice)
    }
  } finally {
    stored = await writer.close()
  }
  if (stored < frames) throw new DOMException('Not all of the audio was stored.', 'QuotaExceededError')
  await store.savePeaks(id, builder.finish())
}

export const isProjectFile = (file: File) =>
  PROJECT_FILES.some((ending) => file.name.toLowerCase().endsWith(ending))

