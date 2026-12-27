import { expect, test, type LaunchOptions, type Page } from '@playwright/test'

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
    for await (const [id, handle] of directory.entries()) {
      // One may be deleted just now.
      const file = await (handle as FileSystemFileHandle).getFile().catch(() => null)
      if (file) files[id] = file.size
    }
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

const FIREFOX_MICROPHONE: LaunchOptions = {
  firefoxUserPrefs: {
    'media.navigator.streams.fake': true,
    'media.navigator.permission.disabled': true,
    'media.autoplay.default': 0,
  },
}

/** For test.use: each browser's own simulated microphone. */
export const withMicrophone = {
  launchOptions: async ({ browserName }: { browserName: string }, use: (options: LaunchOptions) => Promise<void>) =>
    use(browserName === 'firefox' ? FIREFOX_MICROPHONE : fakeMicrophone()),
}

/** Chromium's debugging tools, for things a page can't do to itself. Skips the test in other browsers. */
export function debuggerFor(page: Page) {
  const browser = page.context().browser()?.browserType().name()
  test.skip(browser !== 'chromium', 'Only Chromium can simulate this')
  return page.context().newCDPSession(page)
}

/** For tests that start a Chromium of their own, which would only repeat them in the other browsers. */
export const chromiumOnly = () => test.skip(test.info().project.name !== 'chromium', 'Starts its own Chromium')

/** Firefox can't pause an offline render, which is how these tests change something halfway. */
export const needsPause = () => test.skip(test.info().project.name === 'firefox', 'Firefox cannot pause an offline render')

/** The clips on the timeline, as opposed to the choices in a menu, which are options too. */
export const clipOptions = (page: Page) => page.getByRole('listbox', { name: 'Clips' }).getByRole('option')

export async function addTrack(page: Page, kind: 'Audio' | 'Drums' | 'Synth' = 'Audio') {
  await button(page, 'Add track').click()
  await page.getByRole('menuitem', { name: kind }).click()
}

const STUDIO = '/src/app/useStudio.ts'
type StudioModule = typeof import('../../src/app/useStudio')
type Taped = { tape: { at: number; samples: Float32Array }[]; tapeReady: boolean }

/** Keeps everything the app sends to the speakers, for heard and heardStarts. */
const tapeOutput = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as Taped
    w.tape = []
    const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown
    const inputs = new WeakMap<BaseAudioContext, AudioNode>()
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options)
        const input = this.createGain()
        inputs.set(this, input)
        const code = `registerProcessor('tape', class extends AudioWorkletProcessor {
          process([input]) { if (input[0]) this.port.postMessage({ at: currentFrame, samples: input[0].slice() }); return true } })`
        void this.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))).then(() => {
          const node = new AudioWorkletNode(this, 'tape')
          // The browser's clock sometimes repeats a step and then catches up, though no sound is lost.
          node.port.onmessage = ({ data }) => w.tape.push({ ...data, at: Math.max(data.at, (w.tape.at(-1)?.at ?? -Infinity) + 128) })
          connect.call(input, node)
          connect.call(node, this.destination)
          w.tapeReady = true
        })
      }
    }
    AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
      const input = inputs.get(this.context)
      if (input && args[0] === this.context.destination) connect.call(this, input)
      return connect.apply(this, args)
    } as typeof AudioNode.prototype.connect
  })

/** Opens the app once everything it plays is being kept. On a slow computer the first sounds would be missed. */
export async function openTaped(page: Page) {
  await tapeOutput(page)
  await page.goto('/')
  await page.waitForFunction(() => (window as unknown as Taped).tapeReady)
}

export const forgetTape = (page: Page) => page.evaluate(() => void ((window as unknown as Taped).tape.length = 0))

/** What has been heard since forgetTape: its loudest sample, and how often it crosses zero each second. */
export const heard = (page: Page) =>
  page.evaluate(() => {
    const samples = (window as unknown as Taped).tape.flatMap((block) => [...block.samples])
    const peak = samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0)
    const loud = samples.filter((x) => Math.abs(x) > peak / 100)
    const crossings = loud.filter((x, i) => i > 0 && x > 0 !== loud[i - 1]! > 0).length
    return { peak, crossingsPerSec: (crossings / Math.max(1, loud.length)) * 48_000 }
  })

/** The loudest sample in the next moment. */
export const levelNow = async (page: Page, ms = 150) => {
  await forgetTape(page)
  await page.waitForTimeout(ms)
  return (await heard(page)).peak
}
/** Before playing, so that the sound of a click can't run into the first beat. */
export const expectSilence = (page: Page) => expect.poll(() => levelNow(page), { timeout: 5000 }).toBeLessThan(0.0001)

/** Seconds into the song at which each short sound begins, with its loudest sample. Only while playing. */
export const heardStarts = (page: Page) =>
  page.evaluate(async (path) => {
    const { transport } = ((await import(/* @vite-ignore */ path)) as StudioModule).getStudio()
    const starts: { sec: number; peak: number }[] = []
    let quietSince = -Infinity
    for (const { at, samples } of (window as unknown as Taped).tape) {
      samples.forEach((x, i) => {
        const sec = (at + i) / 48_000 - transport.startedAtSec
        if (Math.abs(x) > 0.02) {
          if (sec - quietSince > 0.02) starts.push({ sec, peak: 0 })
          quietSince = sec
          const last = starts.at(-1)!
          last.peak = Math.max(last.peak, Math.abs(x))
        }
      })
    }
    return starts
  }, STUDIO)
