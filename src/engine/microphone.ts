import type { CaptureReply, CaptureRequest } from './capture.worklet'
import captureUrl from './capture.worklet.ts?worker&url'

const STOP_WAIT_MS = 1000

export class MicrophoneError extends Error {
  constructor(
    readonly reason: 'denied' | 'missing' | 'busy' | 'unknown',
    cause: unknown,
  ) {
    super(`Microphone unavailable: ${reason}`, { cause })
    this.name = 'MicrophoneError'
  }
}

export interface CaptureEnd {
  /** Audio-clock frame just after the last sample. */
  endFrame: number
  /** Frames the browser skipped, which are silent in the recording. */
  skippedFrames: number
}

export interface Microphone {
  readonly track: MediaStreamTrack
  readonly label: string
  readonly deviceId: string
  /** True when the chosen device was missing, so another one is in use. */
  readonly isSubstitute: boolean
  /** Delay the device reports for itself, or 0 if it does not say. */
  readonly reportedLatencySec: number
  /** Loudest sample in each 1/200 s, several at a time. Counted from the first recorded sample once recording. */
  onLevel(listener: (peaks: Float32Array) => void): void
  /** Unplugged, or permission withdrawn. */
  onEnded(listener: () => void): void
  /** Starts sending samples. Resolves with the audio-clock frame of the first one. */
  record(sink: MessagePort): Promise<number>
  /** Sends what is left, then releases the device. */
  stop(): Promise<CaptureEnd>
}

const loaded = new WeakMap<AudioContext, Promise<void>>()

function loadCapture(ctx: AudioContext): Promise<void> {
  let loading = loaded.get(ctx)
  if (!loading) {
    loading = ctx.audioWorklet.addModule(captureUrl)
    loaded.set(ctx, loading)
    loading.catch(() => loaded.delete(ctx))
  }
  return loading
}

function reasonFor(error: unknown): MicrophoneError['reason'] {
  // Not always a DOMException: Firefox has a type of its own for a missing device.
  switch (error instanceof Error ? error.name : '') {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'denied'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing'
    case 'NotReadableError':
    case 'AbortError':
      return 'busy'
    default:
      return 'unknown'
  }
}

async function openStream(deviceId?: string): Promise<{ stream: MediaStream; isSubstitute: boolean }> {
  const request = (device?: string) =>
    navigator.mediaDevices.getUserMedia({
      audio: {
        ...(device && { deviceId: { exact: device } }),
        channelCount: 1,
        // Made for calls. All three damage music.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
  try {
    try {
      return { stream: await request(deviceId), isSubstitute: false }
    } catch (error) {
      if (!deviceId || reasonFor(error) !== 'missing') throw error
      return { stream: await request(), isSubstitute: true }
    }
  } catch (error) {
    throw new MicrophoneError(reasonFor(error), error)
  }
}

/** Asks for permission if needed. The sound goes nowhere but the recording, so it cannot feed back. */
export async function openMicrophone(ctx: AudioContext, deviceId?: string): Promise<Microphone> {
  const { stream, isSubstitute } = await openStream(deviceId)
  const track = stream.getAudioTracks()[0]!
  try {
    await Promise.all([loadCapture(ctx), ctx.resume()])
    return connect(ctx, stream, track, isSubstitute)
  } catch (error) {
    track.stop()
    throw new MicrophoneError('unknown', error)
  }
}

function connect(ctx: AudioContext, stream: MediaStream, track: MediaStreamTrack, isSubstitute: boolean): Microphone {
  const source = ctx.createMediaStreamSource(stream)
  const capture = new AudioWorkletNode(ctx, 'capture', {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: 'explicit',
  })
  source.connect(capture)

  let onLevel: (peaks: Float32Array) => void = () => {}
  let onFirst: (frame: number) => void = () => {}
  let onEnd: (end: CaptureEnd) => void = () => {}
  let stopping: Promise<CaptureEnd> | null = null
  capture.port.onmessage = ({ data }: MessageEvent<CaptureReply>) => {
    if ('peaks' in data) onLevel(data.peaks)
    else if ('firstFrame' in data) onFirst(data.firstFrame)
    else onEnd(data)
  }
  const send = (message: CaptureRequest, transfer: Transferable[] = []) => capture.port.postMessage(message, transfer)
  const settings = track.getSettings() as MediaTrackSettings & { latency?: number }

  return {
    track,
    label: track.label,
    deviceId: settings.deviceId ?? '',
    isSubstitute,
    reportedLatencySec: settings.latency ?? 0,
    onLevel: (listener) => void (onLevel = listener),
    // Firefox doesn't pass this on to listeners added in the usual way.
    onEnded: (listener) => void (track.onended = listener),
    record: (sink) =>
      new Promise((resolve) => {
        onFirst = resolve
        send({ sink }, [sink])
      }),
    stop() {
      stopping ??= new Promise<CaptureEnd>((resolve) => {
        onEnd = resolve
        send({ stop: true })
        // A suspended context may never answer.
        const endFrame = Math.round(ctx.currentTime * ctx.sampleRate)
        setTimeout(() => resolve({ endFrame, skippedFrames: 0 }), STOP_WAIT_MS)
      }).finally(() => {
        track.stop()
        source.disconnect()
        capture.port.close()
      })
      return stopping
    },
  }
}

/** Names are only available once permission has been given. */
export async function listInputs(): Promise<{ deviceId: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((device) => device.kind === 'audioinput' && device.deviceId)
    .map(({ deviceId, label }) => ({ deviceId, label }))
}
