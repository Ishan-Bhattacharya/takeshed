import type { Page } from '@playwright/test'

export const BLANK = '/tests/e2e/blank.html'

/** A mono 16-bit WAV of what the function gives for each frame. */
function monoWav(frames: number, rate: number, sample: (frame: number) => number): Buffer {
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + frames * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < frames; i++) wav.writeInt16LE(sample(i) * 32_767, 44 + i * 2)
  return wav
}

/** A quiet 220 Hz tone. */
export const toneWav = (seconds: number, rate = 8000): Buffer =>
  monoWav(seconds * rate, rate, (i) => Math.sin((i / rate) * 220 * 2 * Math.PI) * 0.244)

/** A short beep on every beat at 120 BPM. */
export const beats = (name: string, seconds: number) => ({
  name,
  mimeType: 'audio/wav',
  buffer: monoWav(seconds * 48_000, 48_000, (i) => (i % 24_000 < 960 ? Math.sin((i % 24_000) * 0.13) * 0.6 : 0)),
})

export const tone = (name = 'tone.wav', seconds = 1) => ({ name, mimeType: 'audio/wav', buffer: toneWav(seconds) })

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
export const position = (page: Page) => page.getByRole('timer', { name: 'Position' })

export async function importFiles(page: Page, files: ReturnType<typeof tone>[]) {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Import audio' }).first().click()
  await (await chooser).setFiles(files)
}

/** Sizes in bytes of the files in one of the app's private folders. */
export const storedFiles = (page: Page, folder: 'pcm' | 'peaks' | 'assets' = 'pcm') =>
  page.evaluate(async (name) => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })
    const files: Record<string, number> = {}
    for await (const [id, handle] of directory.entries()) files[id] = (await (handle as FileSystemFileHandle).getFile()).size
    return files
  }, folder)

/** Makes the page note the loudest sample in everything it schedules, as window.loudest. */
export const listen = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { loudest: number }
    w.loudest = 0
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      for (const x of this.buffer!.getChannelData(0)) w.loudest = Math.max(w.loudest, Math.abs(x))
      return start.apply(this, args)
    }
  })
export const loudest = (page: Page) => page.evaluate(() => (window as unknown as { loudest: number }).loudest)

/** Chromium with a simulated microphone, which beeps, and a simulated answer to the permission prompt. */
export const fakeMicrophone = (answer: 'allow' | 'deny' = 'allow') => ({
  args: [
    '--use-fake-device-for-media-stream',
    `--use-fake-ui-for-media-stream${answer === 'deny' ? '=deny' : ''}`,
    '--autoplay-policy=no-user-gesture-required',
  ],
})

/** The clips on the timeline, as opposed to the choices in a menu, which are options too. */
export const clipOptions = (page: Page) => page.getByRole('listbox', { name: 'Clips' }).getByRole('option')

export async function addTrack(page: Page, kind: 'Audio' | 'Drums' | 'Synth' = 'Audio') {
  await button(page, 'Add track').click()
  await page.getByRole('menuitem', { name: kind }).click()
}
