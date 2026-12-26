/// Writes raw samples to the private file system. Runs in a worker because only workers can write in place,
/// which is what lets a take survive a crash.

const FLUSH_EVERY_MS = 500
/** If the audio thread is suspended, its end marker may never come. */
const SINK_WAIT_MS = 2000
const BYTES = Float32Array.BYTES_PER_ELEMENT

// TypeScript only describes this in its worker library, which clashes with the page's.
interface SyncAccessHandle {
  write(data: Float32Array, options: { at: number }): number
  truncate(size: number): void
  flush(): void
  close(): void
}

/** Asks whether this many more bytes would fit. */
export type RoomRequest = { folder: string; roomFor: number; reply: MessagePort }
export type WorkerRequest = { folder: string; id: string; channels: number; control: MessagePort; sink: MessagePort }
export type ControlRequest = { samples: Float32Array; ticket: number } | { close: true; awaitSink: boolean }
export type ControlReply =
  | { ready: true }
  | { failedToOpen: string }
  | { written: number }
  | { saved: number }
  | { error: { name: string; message: string } }
  | { closed: number }
export type SinkMessage = { samples: Float32Array } | { end: true }

async function openHandle(folder: string, id: string): Promise<SyncAccessHandle> {
  const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true })
  const file = (await directory.getFileHandle(id, { create: true })) as FileSystemFileHandle & {
    createSyncAccessHandle(): Promise<SyncAccessHandle>
  }
  return file.createSyncAccessHandle()
}

/** Sizes an empty file to find out, because the free space browsers report can be a fixed, made-up figure. */
async function hasRoomFor({ folder, roomFor, reply }: RoomRequest): Promise<void> {
  const id = crypto.randomUUID()
  let fits = true
  try {
    const handle = await openHandle(folder, id)
    try {
      handle.truncate(roomFor)
    } catch {
      fits = false
    } finally {
      handle.close()
    }
  } catch {
    fits = false
  }
  const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true })
  await directory.removeEntry(id).catch(() => {})
  reply.postMessage(fits)
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest | RoomRequest>) => {
  if ('roomFor' in data) return hasRoomFor(data)
  const { folder, id, channels, control, sink } = data
  const reply = (message: ControlReply) => control.postMessage(message)

  let handle: SyncAccessHandle
  try {
    handle = await openHandle(folder, id)
    handle.truncate(0)
  } catch (error) {
    reply({ failedToOpen: String(error) })
    return
  }

  let bytes = 0
  let failed = false
  let sinkEnded = false
  let onSinkEnd = () => {}
  const frames = () => Math.floor(bytes / (BYTES * channels))

  const flush = () => {
    try {
      handle.flush()
      reply({ saved: frames() })
    } catch (error) {
      fail(error)
    }
  }
  const fail = (error: unknown) => {
    if (failed) return
    failed = true
    const { name, message } = error instanceof Error || error instanceof DOMException ? error : new Error(String(error))
    reply({ error: { name, message } })
  }
  const write = (samples: Float32Array) => {
    if (failed) return
    try {
      const written = handle.write(samples, { at: bytes })
      bytes += written
      if (written < samples.byteLength) throw new DOMException('The disk is full.', 'QuotaExceededError')
    } catch (error) {
      fail(error)
    }
  }
  const timer = setInterval(flush, FLUSH_EVERY_MS)

  sink.onmessage = ({ data: message }: MessageEvent<SinkMessage>) => {
    if ('samples' in message) return write(message.samples)
    sinkEnded = true
    onSinkEnd()
  }

  control.onmessage = async ({ data: message }: MessageEvent<ControlRequest>) => {
    if ('samples' in message) {
      write(message.samples)
      if (!failed) reply({ written: message.ticket })
      return
    }
    if (message.awaitSink && !sinkEnded) {
      await new Promise<void>((resolve) => {
        onSinkEnd = resolve
        setTimeout(resolve, SINK_WAIT_MS)
      })
    }
    clearInterval(timer)
    try {
      // A write cut short by a full disk can end partway through a frame.
      bytes = frames() * BYTES * channels
      handle.truncate(bytes)
      handle.flush()
    } catch (error) {
      fail(error)
    }
    handle.close()
    reply({ closed: frames() })
    control.close()
    sink.close()
  }
  reply({ ready: true })
}
