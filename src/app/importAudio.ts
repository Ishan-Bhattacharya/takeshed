import type { Command } from '../model/commands'
import { createTrack, type AudioAsset } from '../model/project'
import type { PcmStore } from '../storage/pcmStore'
import { storeAudio } from './storeAudio'

export const TRACK_COLORS = [
  '#c8553d',
  '#2f7f79',
  '#d99a2b',
  '#4a5fa5',
  '#7d8c3a',
  '#a34a78',
  '#4b8fb8',
  '#8a5a3c',
] as const

export interface ImportedTrack {
  command: Extract<Command, { type: 'addAudioTrack' }>
  peaks: Float32Array
}

export interface FailedImport {
  name: string
  reason: 'unreadable' | 'storage'
}

export interface ImportResult {
  added: ImportedTrack[]
  failed: FailedImport[]
}

export interface ImportDeps {
  /** May detach the buffer it is given. */
  decode(data: ArrayBuffer): Promise<AudioBuffer>
  store: PcmStore
  firstColorIndex: number
}

export async function importAudio(files: File[], deps: ImportDeps): Promise<ImportResult> {
  const added: ImportedTrack[] = []
  const failed: FailedImport[] = []

  // One at a time: decoded audio is large, so decoding a whole batch at once could exhaust memory.
  for (const file of files) {
    let buffer: AudioBuffer
    try {
      buffer = await deps.decode(await file.arrayBuffer())
    } catch {
      failed.push({ name: file.name, reason: 'unreadable' })
      continue
    }

    const asset: AudioAsset = {
      id: crypto.randomUUID(),
      name: file.name,
      durationSec: buffer.duration,
      channels: buffer.numberOfChannels,
    }
    let peaks: Float32Array
    try {
      peaks = await storeAudio(asset.id, buffer, deps.store)
    } catch {
      failed.push({ name: file.name, reason: 'storage' })
      continue
    }

    const track = createTrack({
      id: crypto.randomUUID(),
      name: file.name.replace(/\.[^.]+$/, '') || file.name,
      color: TRACK_COLORS[(deps.firstColorIndex + added.length) % TRACK_COLORS.length]!,
      clips: [
        { id: crypto.randomUUID(), assetId: asset.id, startBeat: 0, offsetSec: 0, durationSec: asset.durationSec },
      ],
    })
    added.push({ command: { type: 'addAudioTrack', track, asset }, peaks })
  }

  return { added, failed }
}
