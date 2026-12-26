import type { Id } from '../model/project'
import type { ControlReply, ControlRequest, RoomRequest, WorkerRequest } from './pcm.worker'

/** Everything is stored and played at this rate, whatever the device uses. */
export const SAMPLE_RATE = 48_000
const BYTES = Float32Array.BYTES_PER_ELEMENT
const AUDIO = 'pcm'
const PEAKS = 'peaks'

export interface PcmWriter {
  /** Hands over a port accepting { samples } and finally { end: true }. close() then waits for that end. */
  takePort(): MessagePort
  /** Interleaved samples. Resolves once written; rejects if they do not fit. */
  append(interleaved: Float32Array): Promise<void>
  /** Called at most once, for a failure on either route. */
  onError(listener: (error: Error) => void): void
  /** Frames known to survive a crash. */
  readonly savedFrames: number
  /** Resolves with the number of frames stored. */
  close(): Promise<number>
}

export interface PcmStore {
  create(id: Id, channels: number): Promise<PcmWriter>
  hasRoomFor(bytes: number): Promise<boolean>
  /** One array per channel, shorter if the audio ends first. */
  read(id: Id, channels: number, fromFrame: number, frames: number): Promise<Float32Array[]>
  frameCount(id: Id, channels: number): Promise<number | null>
  /** All of the interleaved samples, without loading them. */
  file(id: Id): Promise<Blob | null>
  savePeaks(id: Id, peaks: Float32Array): Promise<void>
  loadPeaks(id: Id): Promise<Float32Array | null>
  remove(id: Id): Promise<void>
  keepOnly(ids: ReadonlySet<Id>): Promise<void>
}

const directory = async (name: string) =>
  (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })

const isNotFound = (error: unknown) => error instanceof DOMException && error.name === 'NotFoundError'

async function openFile(folder: string, id: Id): Promise<File | null> {
  try {
    return await (await (await directory(folder)).getFileHandle(id)).getFile()
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

async function removeFile(folder: string, id: Id): Promise<void> {
  try {
    await (await directory(folder)).removeEntry(id)
  } catch (error) {
    if (!isNotFound(error)) throw error
  }
}

export function createPcmStore(): PcmStore {
  let shared: Worker | null = null
  const getWorker = () =>
    (shared ??= new Worker(new URL('./pcm.worker.ts', import.meta.url), { type: 'module' }))
  /** Finished files never change, so each is opened once. */
  const files = new Map<Id, Promise<File | null>>()

  const audioFile = (id: Id) => {
    let file = files.get(id)
    if (!file) {
      file = openFile(AUDIO, id)
      files.set(id, file)
      file.then(
        (found) => found ?? files.delete(id),
        () => files.delete(id),
      )
    }
    return file
  }

  return {
    async create(id, channels) {
      files.delete(id)
      const worker = getWorker()
      const control = new MessageChannel()
      const sink = new MessageChannel()
      const waiting = new Map<number, { resolve(): void; reject(error: Error): void }>()
      let ticket = 0
      let savedFrames = 0
      let failure: Error | null = null
      let onError: ((error: Error) => void) | null = null
      let sinkTaken = false
      let onClosed: (frames: number) => void = () => {}
      let closing: Promise<number> | null = null

      const ready = new Promise<void>((resolve, reject) => {
        control.port1.onmessage = ({ data }: MessageEvent<ControlReply>) => {
          if ('ready' in data) resolve()
          else if ('failedToOpen' in data) reject(new Error(data.failedToOpen))
          else if ('saved' in data) savedFrames = data.saved
          else if ('closed' in data) onClosed(data.closed)
          else if ('written' in data) {
            waiting.get(data.written)?.resolve()
            waiting.delete(data.written)
          } else {
            failure = new DOMException(data.error.message, data.error.name)
            for (const { reject: refuse } of waiting.values()) refuse(failure)
            waiting.clear()
            onError?.(failure)
          }
        }
        worker.onerror = (event) => reject(new Error(event.message || 'The storage worker could not start.'))
      })
      const request: WorkerRequest = { folder: AUDIO, id, channels, control: control.port2, sink: sink.port2 }
      worker.postMessage(request, [control.port2, sink.port2])
      await ready
      const send = (message: ControlRequest, transfer: Transferable[] = []) =>
        control.port1.postMessage(message, transfer)

      return {
        takePort() {
          sinkTaken = true
          return sink.port1
        },
        append(samples) {
          if (failure) return Promise.reject(failure)
          return new Promise((resolve, reject) => {
            waiting.set(++ticket, { resolve, reject })
            send({ samples, ticket }, [samples.buffer])
          })
        },
        onError(listener) {
          onError = listener
          if (failure) listener(failure)
        },
        get savedFrames() {
          return savedFrames
        },
        close() {
          closing ??= new Promise((resolve) => {
            onClosed = (frames) => {
              control.port1.close()
              resolve(frames)
            }
            send({ close: true, awaitSink: sinkTaken })
          })
          return closing
        },
      }
    },

    hasRoomFor(bytes) {
      const { port1, port2 } = new MessageChannel()
      return new Promise((resolve) => {
        port1.onmessage = ({ data }: MessageEvent<boolean>) => {
          resolve(data)
          port1.close()
        }
        const request: RoomRequest = { folder: AUDIO, roomFor: bytes, reply: port2 }
        getWorker().postMessage(request, [port2])
      })
    },

    async read(id, channels, fromFrame, frames) {
      const file = await audioFile(id)
      if (!file) throw new DOMException(`No stored audio for ${id}`, 'NotFoundError')
      const frameBytes = BYTES * channels
      const end = Math.min(Math.floor(file.size / frameBytes), fromFrame + frames)
      const count = Math.max(0, end - fromFrame)
      const data = new Float32Array(await file.slice(fromFrame * frameBytes, (fromFrame + count) * frameBytes).arrayBuffer())
      if (channels === 1) return [data]
      return Array.from({ length: channels }, (_, channel) => {
        const samples = new Float32Array(count)
        for (let i = 0; i < count; i++) samples[i] = data[i * channels + channel]!
        return samples
      })
    },

    file: audioFile,

    async frameCount(id, channels) {
      const file = await audioFile(id)
      return file && Math.floor(file.size / (BYTES * channels))
    },

    async savePeaks(id, peaks) {
      // Older Safari can't write whole files safely. It works the waveform out again each time instead.
      if (!('createWritable' in FileSystemFileHandle.prototype)) return
      const file = await (await directory(PEAKS)).getFileHandle(id, { create: true })
      const writable = await file.createWritable()
      // Nothing replaces the file until close(), so it is either complete or absent.
      await writable.write(peaks as Float32Array<ArrayBuffer>)
      await writable.close()
    },

    async loadPeaks(id) {
      const file = await openFile(PEAKS, id)
      return file && file.size > 0 ? new Float32Array(await file.arrayBuffer()) : null
    },

    async remove(id) {
      files.delete(id)
      await Promise.all([removeFile(AUDIO, id), removeFile(PEAKS, id)])
    },

    async keepOnly(ids) {
      for (const folder of [AUDIO, PEAKS]) {
        const unused: string[] = []
        for await (const name of (await directory(folder)).keys()) if (!ids.has(name)) unused.push(name)
        for (const id of unused) {
          files.delete(id)
          await removeFile(folder, id)
        }
      }
    },
  }
}
