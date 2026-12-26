import { RENDER_RATE, renderMix, type RenderOptions } from '../engine/render'
import type { ReadAudio } from '../engine/streamPlayer'
import type { Project } from '../model/project'
import type { WavReply, WavRequest } from './wav.worker'

const EXPORT_RATE = 44_100
/** Share of the work that is rendering. The rest is converting. */
const RENDER_SHARE = 0.95

/** Makes the finished file: what playback sounds like, as a 16-bit stereo WAV. */
export async function exportWav(
  project: Project,
  read: ReadAudio,
  { signal, onProgress }: RenderOptions,
): Promise<{ file: Blob; peakDb: number }> {
  const rendered = await renderMix(project, read, {
    signal,
    onProgress: (fraction) => onProgress(fraction * RENDER_SHARE),
  })
  signal.throwIfAborted()
  const { file, peak } = await convert({ sides: rendered, fromRate: RENDER_RATE, toRate: EXPORT_RATE }, signal)
  onProgress(1)
  return { file: new Blob([file], { type: 'audio/wav' }), peakDb: 20 * Math.log10(peak) }
}

/** The project's name, without characters that file systems refuse. */
export function fileName(projectName: string, ending: string): string {
  const clean = projectName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/^[\s.]+|[\s.]+$/g, '')
  return `${clean || 'Untitled'}${ending}`
}

/** Hands a file to the browser to save. */
export function download(file: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  // The browser needs the address until it has begun saving.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

function convert(request: WavRequest, signal: AbortSignal): Promise<WavReply> {
  const worker = new Worker(new URL('./wav.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<WavReply>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    worker.onmessage = ({ data }: MessageEvent<WavReply>) => resolve(data)
    worker.onerror = (event) => reject(new Error(event.message || 'The file could not be written.'))
    worker.postMessage(
      request,
      request.sides.map((side) => side.buffer),
    )
  }).finally(() => worker.terminate())
}
